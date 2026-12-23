import { auth } from "@/server/auth/auth";
import { prisma } from "@/server/db/prisma";

export async function getLedgerForRequest(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  return { user: session.user, ledger: await ensureLedgerForUser(session.user.id) };
}

/** 取得使用者的帳本；第一次使用時建立帳本與預設分類、付款來源。網頁 session 與捷徑設定碼共用。 */
export async function ensureLedgerForUser(userId: string) {
  // 每個請求都會經過這裡：帳本已經有預設資料時只查一次，不開交易也不上鎖。
  const ready = await prisma.ledger.findFirst({
    where: {
      ownerUserId: userId,
      AND: [{ categories: { some: { kind: "expense" } } }, { categories: { some: { kind: "income" } } }],
      paymentSources: { some: {} },
    },
  });
  return ready ?? createOrSeedLedger(userId);
}

async function createOrSeedLedger(userId: string) {
  let ledger;
  try {
    ledger = await prisma.$transaction(async (tx) => {
      let current = await tx.ledger.findUnique({ where: { ownerUserId: userId } });
      if (!current) current = await tx.ledger.create({ data: { ownerUserId: userId } });
      // Serialize first-use seeding when several page requests arrive together.
      await tx.$queryRaw`SELECT ledger_id FROM ledgers WHERE ledger_id = ${current.id}::uuid FOR UPDATE`;
      current = await tx.ledger.findUniqueOrThrow({ where: { id: current.id } });
      const categories = await tx.category.findMany({ where: { ledgerId: current.id } });
      const sources = await tx.paymentSource.findMany({ where: { ledgerId: current.id } });
      // 只在完全沒有資料時建立。封存或清除預設值是使用者的選擇，之後的請求不能把它補回來。
      const seededExpense = categories.some((item) => item.kind === "expense")
        ? null
        : await tx.category.create({ data: { ledgerId: current.id, kind: "expense", name: "餐飲" } });
      if (!categories.some((item) => item.kind === "income")) {
        await tx.category.create({ data: { ledgerId: current.id, kind: "income", name: "薪資" } });
      }
      const seededSource = sources.length > 0
        ? null
        : await tx.paymentSource.create({ data: { ledgerId: current.id, name: "現金", sourceType: "cash" } });
      if (seededExpense || seededSource) {
        current = await tx.ledger.update({ where: { id: current.id }, data: {
          ...(seededExpense ? { defaultCategoryId: seededExpense.id } : {}),
          ...(seededSource ? { defaultPaymentSourceId: seededSource.id } : {}),
        } });
      }
      return current;
    });
  } catch (error) {
    // A concurrent process may have created the unique user ledger first.
    ledger = await prisma.ledger.findUnique({ where: { ownerUserId: userId } });
    if (!ledger) throw error;
  }
  return ledger;
}

export function jsonError(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

export function monthRange(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    start: new Date(Date.UTC(year, monthNumber - 1, 1)),
    end: new Date(Date.UTC(year, monthNumber, 1)),
  };
}
