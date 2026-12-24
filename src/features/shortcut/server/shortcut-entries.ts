import { z } from "zod";
import type { Category, CategoryKind, Ledger, PaymentSource } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { currentTaipeiDate } from "@/shared/server/clock";
import type { PaymentMethodValue } from "@/shared/domain/display-order";
import { writeOnce } from "@/shared/server/idempotent-write";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { displayOrder } from "@/features/settings/server/settings";
import {
  entryMessage,
  matchCardToSource,
  numberedLabels,
  parseShortcutAmount,
  paymentMethodForSource,
} from "@/features/shortcut/domain/shortcut-entry";

type Labelled<T> = { item: T; label: string };
type ShortcutError = { status: number; code: string; message: string; detail?: string; retryable?: true };

const byCreation = <T extends { id: string; createdAt: Date }>(items: T[]) =>
  [...items].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));

/** 未封存分類的選單標籤，順序同設定頁：大類後面緊接它的子類別，子類別寫成「餐飲 › 早餐」。 */
async function categoryChoices(ledgerId: string, kind: CategoryKind): Promise<Labelled<Category>[]> {
  const all = await prisma.category.findMany({ where: { ledgerId, kind }, orderBy: [...displayOrder] });
  const byId = new Map(all.map((category) => [category.id, category]));
  const active = all.filter((category) => !category.archivedAt);
  const path = (category: Category) => {
    const parent = category.parentId ? byId.get(category.parentId) : undefined;
    return parent ? `${parent.name} › ${category.name}` : category.name;
  };
  const labels = numberedLabels(byCreation(active).map((category) => ({ id: category.id, label: path(category) })));
  const ordered: Category[] = [];
  for (const parent of active.filter((category) => !category.parentId)) {
    ordered.push(parent, ...active.filter((category) => category.parentId === parent.id));
  }
  // 大類已封存的子類別（封存大類時會一併封存，正常不會出現）仍可選，排在最後。
  ordered.push(...active.filter((category) => !ordered.includes(category)));
  return ordered.map((item) => ({ item, label: labels.get(item.id)! }));
}

/** 兩層選單：第一層是大類；第二層是大類本身加上它的子類別，沒有子類別時為空。 */
function categoryMenu(choices: Labelled<Category>[]) {
  const listed = new Set<string>();
  const groups: string[] = [];
  const subcategories: Record<string, string[]> = {};
  for (const choice of choices) {
    if (listed.has(choice.item.id)) continue;
    const children = choices.filter((child) => child.item.parentId === choice.item.id);
    groups.push(choice.label);
    subcategories[choice.label] = children.length ? [choice.label, ...children.map((child) => child.label)] : [];
    listed.add(choice.item.id);
    children.forEach((child) => listed.add(child.item.id));
  }
  return { groups, subcategories };
}

/** 未封存付款來源的選單標籤，依使用者排的順序。 */
async function paymentSourceChoices(ledgerId: string): Promise<Labelled<PaymentSource>[]> {
  const active = await prisma.paymentSource.findMany({ where: { ledgerId, archivedAt: null }, orderBy: [...displayOrder] });
  const labels = numberedLabels(byCreation(active).map((source) => ({ id: source.id, label: source.name })));
  return active.map((item) => ({ item, label: labels.get(item.id)! }));
}

export async function getShortcutOptions(ledger: Ledger) {
  const [expense, income, sources] = await Promise.all([
    categoryChoices(ledger.id, "expense"),
    categoryChoices(ledger.id, "income"),
    paymentSourceChoices(ledger.id),
  ]);
  return {
    categoryMenus: { expense: categoryMenu(expense), income: categoryMenu(income) },
    // 一層的支出分類清單，保留給舊版捷徑。
    categories: expense.map((choice) => choice.label),
    paymentSources: sources.map((choice) => choice.label),
    defaults: {
      category: expense.find((choice) => choice.item.id === ledger.defaultCategoryId)?.label ?? null,
      paymentSource: sources.find((choice) => choice.item.id === ledger.defaultPaymentSourceId)?.label ?? null,
    },
  };
}

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((value) => value || undefined);
// Wallet 給的商家或卡片名稱可能很長，截斷而不是拒絕，免得自動記帳失敗。
const clippedText = (max: number) => z.string().trim().optional().transform((value) => value?.slice(0, max) || undefined);

const entrySchema = z.object({
  kind: z.enum(["expense", "income"]).optional(),
  amount: z.union([z.number(), z.string()]),
  title: optionalText(120),
  merchant: clippedText(120),
  category: optionalText(200),
  paymentSource: optionalText(200),
  card: clippedText(120),
  transactionDate: z.iso.date().optional(),
  note: optionalText(500),
});

export type ShortcutEntryResult =
  | { error: ShortcutError }
  | { replay: { status: number; body: unknown } }
  | { created: { message: string; transaction: ReturnType<typeof toTransactionSummary> } };

/** 支出沒有帶分類時：有商家就沿用同一商家最近一筆一般支出的分類，沒有商家就看同一項目。 */
async function previousCategoryId(ledgerId: string, title: string, merchant: string | undefined) {
  const previous = await prisma.transaction.findFirst({
    where: {
      ledgerId,
      kind: "expense",
      ...(merchant ? { merchant: { equals: merchant, mode: "insensitive" } } : { title: { equals: title, mode: "insensitive" } }),
      category: { archivedAt: null },
    },
    orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
    select: { categoryId: true },
  });
  return previous?.categoryId ?? null;
}

/**
 * 捷徑記下一筆一般支出或收入。手動記帳送 kind／title／merchant／transactionDate／category，支出另送 paymentSource（選單標籤）；
 * Apple Pay 刷卡自動化送 amount（Wallet 的金額文字）／merchant／card，分類沿用同一商家上次的分類。
 */
export async function recordShortcutEntry(ledger: Ledger, body: unknown, eventKey?: string): Promise<ShortcutEntryResult> {
  const record = typeof body === "object" && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : null;
  if (!record || !Object.hasOwn(record, "amount")) {
    return { error: { status: 422, code: "REQUIRED_FIELD_MISSING", message: "缺少必填欄位", detail: "沒有收到金額" } };
  }
  const parsed = entrySchema.safeParse(record);
  if (!parsed.success) return { error: { status: 422, code: "VALIDATION_FAILED", message: "輸入格式不正確" } };
  const input = parsed.data;
  const kind = input.kind ?? "expense";

  const amount = parseShortcutAmount(input.amount);
  if (!amount.ok && amount.code === "FOREIGN_CURRENCY") {
    return { error: { status: 422, code: "FOREIGN_CURRENCY", message: "外幣消費請到網站手動記帳", detail: `外幣消費（${amount.text}）請到網站手動記帳` } };
  }
  if (!amount.ok) return { error: { status: 422, code: "AMOUNT_INVALID", message: "金額需為大於 0 的整數元" } };

  const card = kind === "expense" ? input.card : undefined;
  const title = input.title ?? input.merchant ?? (card ? "Apple Pay 消費" : undefined);
  if (!title) return { error: { status: 422, code: "REQUIRED_FIELD_MISSING", message: "缺少必填欄位", detail: "請輸入品項" } };

  const [categories, sources] = await Promise.all([categoryChoices(ledger.id, kind), paymentSourceChoices(ledger.id)]);

  // 分類：選單標籤；支出沒帶時沿用同一商家（沒有商家時同一項目）最近一筆的分類，再沒有就用記帳預設分類。收入必須帶分類。
  let category: Labelled<Category> | undefined;
  if (input.category) {
    category = categories.find((choice) => choice.label === input.category);
    if (!category) return { error: { status: 422, code: "CATEGORY_UNAVAILABLE", message: "分類不可用", detail: `分類「${input.category}」已不在選單中，請重新執行捷徑` } };
  } else if (kind === "expense") {
    const categoryId = await previousCategoryId(ledger.id, title, input.merchant) ?? ledger.defaultCategoryId;
    category = categories.find((choice) => choice.item.id === categoryId);
  }
  if (!category) return { error: { status: 422, code: "REQUIRED_FIELD_MISSING", message: "請選擇分類", detail: "沒有可用的分類，請選擇分類或到網站設定記帳預設分類" } };

  // 付款來源（只用於支出）：選單標籤；Apple Pay 以卡片名稱對應，對應不到就記成信用卡、不指定來源；都沒有時用記帳預設付款來源。
  let source: Labelled<PaymentSource> | undefined;
  let paymentMethod: PaymentMethodValue | null = null;
  let unmatchedCard: string | undefined;
  if (kind === "expense") {
    if (input.paymentSource) {
      source = sources.find((choice) => choice.label === input.paymentSource);
      if (!source) return { error: { status: 422, code: "PAYMENT_SOURCE_UNAVAILABLE", message: "付款來源不可用", detail: `付款來源「${input.paymentSource}」已不在選單中，請重新執行捷徑` } };
      paymentMethod = paymentMethodForSource(source.item);
    } else if (card) {
      const cards = sources.filter((choice) => choice.item.sourceType !== "cash");
      const matched = matchCardToSource(card, cards.map((choice) => ({ id: choice.item.id, name: choice.item.name })));
      source = matched ? cards.find((choice) => choice.item.id === matched.id) : undefined;
      paymentMethod = source ? paymentMethodForSource(source.item) : "credit_card";
      if (!source) unmatchedCard = card;
    } else {
      source = sources.find((choice) => choice.item.id === ledger.defaultPaymentSourceId);
      paymentMethod = source ? paymentMethodForSource(source.item) : ledger.defaultPaymentMethod ?? "cash";
    }
  }

  const message = entryMessage({ kind, amount: amount.amount, categoryLabel: category.label, unmatchedCard });
  const transactionDate = input.transactionDate ?? currentTaipeiDate();
  const categoryId = category.item.id;

  const result = await writeOnce(ledger.id, eventKey, "POST /shortcut/entries", input, async (tx) => {
    const created = await tx.transaction.create({
      data: {
        ledgerId: ledger.id,
        kind,
        amount: amount.amount,
        title,
        merchant: input.merchant ?? null,
        transactionDate: new Date(`${transactionDate}T00:00:00.000Z`),
        categoryId,
        paymentMethod,
        paymentSourceId: source?.item.id ?? null,
        note: input.note,
        createdVia: "shortcut",
      },
      ...transactionView,
    });
    return { body: { message, transaction: toTransactionSummary(created) }, targetType: "transaction", targetId: created.id };
  }, 201, "shortcut");

  if ("error" in result && result.error) {
    const { status, code, message: errorMessage } = result.error;
    return { error: { status, code, message: errorMessage, ...("retryable" in result.error ? { retryable: true as const } : {}) } };
  }
  if ("replay" in result && result.replay) return { replay: result.replay };
  return { created: result.success.body as { message: string; transaction: ReturnType<typeof toTransactionSummary> } };
}
