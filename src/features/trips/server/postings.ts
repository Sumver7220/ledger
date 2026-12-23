import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/shared/domain/errors";
import { prisma } from "@/shared/server/db/prisma";
import { postingFor, type TripParty } from "@/features/trips/domain/trip-math";
import { suggestedPaymentMethod } from "@/shared/domain/payment-methods";
import { debtBalance } from "@/features/debts/domain/debt-balance";
import type { Tx } from "./access";

/** 一本帳本在旅行裡的身分：建立者或已加入的同行的人。 */
export type TripSide = {
  party: TripParty;
  ledgerId: string;
  /** 這本帳本裡代表另一位的對象。 */
  counterpartyId: string;
};

export type TripPostingContext = {
  tripId: string;
  cashPaymentSourceId: string | null;
  sides: TripSide[];
};

type ExpenseRow = Prisma.TripExpenseGetPayload<{ include: { postings: true } }>;

/** 旅行的各帳本身分；同行的人還沒加入時只有建立者。 */
export async function loadPostingContext(tx: Tx, tripId: string): Promise<TripPostingContext> {
  const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId }, include: { member: true } });
  const sides: TripSide[] = [{ party: "owner", ledgerId: trip.ownerLedgerId, counterpartyId: trip.companionCounterpartyId }];
  if (trip.member?.status === "joined" && trip.member.counterpartyId) {
    sides.push({ party: "companion", ledgerId: trip.member.ledgerId, counterpartyId: trip.member.counterpartyId });
  }
  return { tripId, cashPaymentSourceId: trip.cashPaymentSourceId, sides };
}

async function categoryFor(tx: Tx, tripId: string, ledgerId: string, tripCategory: ExpenseRow["tripCategory"]) {
  const mapping = await tx.tripCategoryMapping.findUnique({ where: { tripId_ledgerId_tripCategory: { tripId, ledgerId, tripCategory } } });
  if (!mapping) throw new DomainError("CATEGORY_UNAVAILABLE");
  return mapping.categoryId;
}

/** 付錢的人那本帳本的付款來源與付款方式。同行的人付款且沒指定（或指定的不在其帳本）時用其記帳預設付款來源。 */
async function paymentFor(tx: Tx, context: TripPostingContext, side: TripSide, expense: ExpenseRow) {
  if (side.party === "owner") {
    const sourceId = expense.method === "cash" ? context.cashPaymentSourceId : expense.paymentSourceId;
    if (!sourceId) throw new DomainError(expense.method === "cash" ? "TRIP_CASH_SOURCE_REQUIRED" : "PAYMENT_SOURCE_UNAVAILABLE");
    const source = await tx.paymentSource.findFirst({ where: { id: sourceId, ledgerId: side.ledgerId } });
    if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
    return { paymentSourceId: source.id, paymentMethod: suggestedPaymentMethod(source.sourceType) as Prisma.TransactionCreateInput["paymentMethod"] };
  }
  if (expense.method !== "cash" && expense.paymentSourceId) {
    const chosen = await tx.paymentSource.findFirst({ where: { id: expense.paymentSourceId, ledgerId: side.ledgerId } });
    if (chosen) return { paymentSourceId: chosen.id, paymentMethod: suggestedPaymentMethod(chosen.sourceType) as Prisma.TransactionCreateInput["paymentMethod"] };
  }
  const ledger = await tx.ledger.findUniqueOrThrow({ where: { id: side.ledgerId }, include: { defaultPaymentSource: true } });
  if (!ledger.defaultPaymentSource) throw new DomainError("DEFAULTS_UNAVAILABLE");
  return {
    paymentSourceId: ledger.defaultPaymentSource.id,
    paymentMethod: (ledger.defaultPaymentMethod ?? suggestedPaymentMethod(ledger.defaultPaymentSource.sourceType)) as Prisma.TransactionCreateInput["paymentMethod"],
  };
}

async function removePosting(tx: Tx, posting: { id: string; transactionId: string; debtId: string | null; ledgerId: string }) {
  if (posting.debtId) await tx.debt.delete({ where: { id: posting.debtId } });
  // 交易刪除時 trip_postings 一併刪除（cascade）。
  await tx.transaction.delete({ where: { id: posting.transactionId } });
}

/** 讓一筆旅行支出在每本帳本的紀錄與往來符合入帳規則：種類相同時就地更新，種類改變時刪掉重建。 */
export async function syncExpensePostings(tx: Tx, context: TripPostingContext, expenseId: string) {
  const expense = await tx.tripExpense.findUniqueOrThrow({ where: { id: expenseId }, include: { postings: true } });
  for (const side of context.sides) {
    const desired = postingFor(side.party, expense.twdAmount, expense.payer, expense.split);
    const existing = expense.postings.find((posting) => posting.ledgerId === side.ledgerId);
    const current = existing ? await tx.transaction.findUniqueOrThrow({ where: { id: existing.transactionId } }) : null;
    if (!desired) {
      if (existing) await removePosting(tx, existing);
      continue;
    }
    const categoryId = await categoryFor(tx, context.tripId, side.ledgerId, expense.tripCategory);
    const payment = desired.kind === "paid_by_other" ? { paymentSourceId: null, paymentMethod: null } : await paymentFor(tx, context, side, expense);
    const fields = {
      transactionDate: expense.spentOn,
      title: expense.title,
      categoryId,
      paymentMethod: payment.paymentMethod,
      paymentSourceId: payment.paymentSourceId,
      merchant: expense.merchant,
      note: expense.note,
      amount: desired.amount,
      paymentTotal: desired.kind === "split_payment" ? desired.paymentTotal : null,
    };
    const debtAmount = desired.kind === "split_payment" ? desired.debtAmount : desired.kind === "paid_by_other" ? desired.amount : 0;
    const direction = desired.kind === "split_payment" ? "advanced" as const : "paid_by_other" as const;

    if (existing && current && current.kind === desired.kind) {
      await tx.transaction.update({ where: { id: current.id }, data: { ...fields, version: { increment: 1 } } });
      if (existing.debtId) {
        await tx.debt.update({ where: { id: existing.debtId }, data: { originalAmount: debtAmount, occurredOn: expense.spentOn, description: expense.title, version: { increment: 1 } } });
      }
      continue;
    }
    if (existing) await removePosting(tx, existing);
    const transaction = await tx.transaction.create({ data: { ledgerId: side.ledgerId, kind: desired.kind, createdVia: "web", ...fields } });
    let debtId: string | null = null;
    if (desired.kind !== "expense") {
      const debt = await tx.debt.create({ data: {
        ledgerId: side.ledgerId,
        counterpartyId: side.counterpartyId,
        direction,
        originalAmount: debtAmount,
        occurredOn: expense.spentOn,
        description: expense.title,
        sourceTransactionId: transaction.id,
        createdVia: "web",
      } });
      debtId = debt.id;
    }
    await tx.tripPosting.create({ data: { tripExpenseId: expense.id, ledgerId: side.ledgerId, transactionId: transaction.id, debtId } });
  }
}

/** 某些帳本中這趟旅行的往來與剩餘金額。 */
export async function tripDebts(tx: Tx, tripId: string, ledgerIds?: string[]) {
  const postings = await tx.tripPosting.findMany({
    where: { expense: { tripId }, debtId: { not: null }, ...(ledgerIds ? { ledgerId: { in: ledgerIds } } : {}) },
    include: { debt: { include: { settlements: true, allocations: true } } },
  });
  return postings.flatMap((posting) => {
    if (!posting.debt) return [];
    const { remainingAmount } = debtBalance(posting.debt.originalAmount, posting.debt.settlements, posting.debt.allocations);
    return [{ ledgerId: posting.ledgerId, debt: posting.debt, remainingAmount }];
  });
}

/** 由旅行管理的交易或往來：在旅行以外修改時回 TRIP_MANAGED。 */
export async function assertNotTripManaged(target: { ledgerId: string; transactionId?: string; debtId?: string }) {
  const id = target.transactionId ?? target.debtId;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const where = target.transactionId ? { transactionId: target.transactionId } : { debtId: target.debtId };
  if (await prisma.tripPosting.findFirst({ where: { ...where, ledgerId: target.ledgerId }, select: { id: true } })) throw new DomainError("TRIP_MANAGED");
}
