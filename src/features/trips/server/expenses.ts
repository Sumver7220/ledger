import { DomainError } from "@/shared/domain/errors";
import { prisma } from "@/shared/server/db/prisma";
import { takeWriteFault } from "@/shared/server/fault-injection";
import { cashTwd, exchangeTotals, type TripCategory, type TripMethod, type TripParty, type TripSplit } from "@/features/trips/domain/trip-math";
import { bumpTrip, dateOnly, memberWrite, type TripViewer, type Tx } from "./access";
import { loadPostingContext, syncExpensePostings } from "./postings";

export type ExpenseInput = {
  spentOn: string;
  title: string;
  tripCategory: TripCategory;
  method: TripMethod;
  foreignAmountCents: number | null;
  twdAmount: number | null;
  payer: TripParty;
  split: TripSplit;
  paymentSourceId?: string;
  merchant?: string | null;
  note?: string | null;
};

/** 依付款方式算出入帳台幣並檢查欄位；回傳要寫進 trip_expenses 的內容。 */
async function expenseData(tx: Tx, trip: { id: string; ownerLedgerId: string; cashPaymentSourceId: string | null; member: { ledgerId: string } | null }, input: ExpenseInput) {
  let twdAmount: number;
  let foreignAmountCents: number | null = null;
  if (input.method === "card") {
    if (input.foreignAmountCents === null || input.twdAmount === null) throw new DomainError("REQUIRED_FIELD_MISSING");
    twdAmount = input.twdAmount;
    foreignAmountCents = input.foreignAmountCents;
  } else if (input.method === "twd") {
    if (input.twdAmount === null) throw new DomainError("REQUIRED_FIELD_MISSING");
    twdAmount = input.twdAmount;
  } else {
    if (input.foreignAmountCents === null) throw new DomainError("REQUIRED_FIELD_MISSING");
    if (input.payer !== "owner") throw new DomainError("TRIP_CASH_PAYER_INVALID");
    const twd = cashTwd(input.foreignAmountCents, exchangeTotals(await tx.tripExchange.findMany({ where: { tripId: trip.id } })));
    if (twd === null) throw new DomainError("TRIP_EXCHANGE_REQUIRED");
    if (!trip.cashPaymentSourceId) throw new DomainError("TRIP_CASH_SOURCE_REQUIRED");
    twdAmount = twd;
    foreignAmountCents = input.foreignAmountCents;
  }
  // 付款來源屬於付錢那個人的帳本，不論是誰記的。同行的人付款且沒指定時為 null，入帳時用其記帳預設付款來源。
  let paymentSourceId: string | null = null;
  if (input.method !== "cash") {
    const payerLedgerId = input.payer === "owner" ? trip.ownerLedgerId : trip.member?.ledgerId ?? null;
    // 同行的人沒加入（或已退出）時沒有帳本可記，付款來源一律不記。
    let sourceId = payerLedgerId ? input.paymentSourceId ?? null : null;
    if (!sourceId && input.payer === "owner") sourceId = (await tx.ledger.findUniqueOrThrow({ where: { id: trip.ownerLedgerId } })).defaultPaymentSourceId;
    if (sourceId || input.payer === "owner") {
      const source = sourceId && payerLedgerId ? await tx.paymentSource.findFirst({ where: { id: sourceId, ledgerId: payerLedgerId, archivedAt: null } }) : null;
      if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
      paymentSourceId = source.id;
    }
  }
  return {
    spentOn: dateOnly(input.spentOn),
    title: input.title,
    tripCategory: input.tripCategory,
    method: input.method,
    foreignAmountCents,
    twdAmount,
    payer: input.payer,
    split: input.split,
    paymentSourceId,
    merchant: input.merchant?.trim() || null,
    note: input.note ?? null,
  };
}

export async function recordExpense(tx: Tx, viewer: TripViewer, tripId: string, input: ExpenseInput) {
  const { trip } = await memberWrite(tx, viewer, tripId, { unsettled: true });
  const data = await expenseData(tx, trip, input);
  const expense = await tx.tripExpense.create({ data: { tripId, ownerLedgerId: trip.ownerLedgerId, ...data } });
  if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
  await syncExpensePostings(tx, await loadPostingContext(tx, tripId), expense.id);
  await bumpTrip(tx, tripId);
  return expense.id;
}

async function findExpense(tx: Tx, tripId: string, expenseId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(expenseId)) throw new DomainError("TRIP_EXPENSE_NOT_FOUND");
  const expense = await tx.tripExpense.findFirst({ where: { id: expenseId, tripId } });
  if (!expense) throw new DomainError("TRIP_EXPENSE_NOT_FOUND");
  return expense;
}

export async function editExpense(viewer: TripViewer, tripId: string, expenseId: string, version: number, input: ExpenseInput) {
  await prisma.$transaction(async (tx) => {
    const { trip } = await memberWrite(tx, viewer, tripId, { unsettled: true });
    const expense = await findExpense(tx, tripId, expenseId);
    if (expense.version !== version) throw new DomainError("VERSION_CONFLICT");
    const data = await expenseData(tx, trip, input);
    await tx.tripExpense.update({ where: { id: expenseId }, data: { ...data, version: { increment: 1 } } });
    if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
    await syncExpensePostings(tx, await loadPostingContext(tx, tripId), expenseId);
    await bumpTrip(tx, tripId);
  });
}

export async function deleteExpense(viewer: TripViewer, tripId: string, expenseId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await memberWrite(tx, viewer, tripId, { unsettled: true });
    const expense = await findExpense(tx, tripId, expenseId);
    if (expense.version !== version) throw new DomainError("VERSION_CONFLICT");
    const postings = await tx.tripPosting.findMany({ where: { tripExpenseId: expenseId } });
    for (const posting of postings) {
      if (posting.debtId) await tx.debt.delete({ where: { id: posting.debtId } });
      await tx.transaction.delete({ where: { id: posting.transactionId } });
    }
    await tx.tripExpense.delete({ where: { id: expenseId } });
    await bumpTrip(tx, tripId);
  });
}
