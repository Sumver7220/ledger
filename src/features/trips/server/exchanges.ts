import { DomainError } from "@/shared/domain/errors";
import { prisma } from "@/shared/server/db/prisma";
import { cashTwd, exchangeTotals } from "@/features/trips/domain/trip-math";
import { bumpTrip, dateOnly, memberWrite, type TripViewer, type Tx } from "./access";
import { loadPostingContext, syncExpensePostings } from "./postings";

export type ExchangeInput = { exchangedOn: string; twdAmount: number; foreignAmountCents: number };

/** 換匯變動後，所有現金支出依新的平均匯率重算台幣，兩邊紀錄一起更新。 */
async function recalculateCash(tx: Tx, tripId: string) {
  const exchanges = await tx.tripExchange.findMany({ where: { tripId } });
  const totals = exchangeTotals(exchanges);
  const cashExpenses = await tx.tripExpense.findMany({ where: { tripId, method: "cash" } });
  if (cashExpenses.length === 0) return;
  const context = await loadPostingContext(tx, tripId);
  for (const expense of cashExpenses) {
    const twd = cashTwd(expense.foreignAmountCents ?? 0, totals);
    if (twd === null) throw new DomainError("TRIP_EXCHANGE_IN_USE");
    if (twd === expense.twdAmount) continue;
    await tx.tripExpense.update({ where: { id: expense.id }, data: { twdAmount: twd, version: { increment: 1 } } });
    await syncExpensePostings(tx, context, expense.id);
  }
}

export async function recordExchange(tx: Tx, viewer: TripViewer, tripId: string, input: ExchangeInput) {
  await memberWrite(tx, viewer, tripId, { unsettled: true });
  const exchange = await tx.tripExchange.create({ data: { tripId, exchangedOn: dateOnly(input.exchangedOn), twdAmount: input.twdAmount, foreignAmountCents: input.foreignAmountCents } });
  await recalculateCash(tx, tripId);
  await bumpTrip(tx, tripId);
  return exchange.id;
}

async function findExchange(tx: Tx, tripId: string, exchangeId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(exchangeId)) throw new DomainError("TRIP_EXCHANGE_NOT_FOUND");
  const exchange = await tx.tripExchange.findFirst({ where: { id: exchangeId, tripId } });
  if (!exchange) throw new DomainError("TRIP_EXCHANGE_NOT_FOUND");
  return exchange;
}

export async function editExchange(viewer: TripViewer, tripId: string, exchangeId: string, version: number, input: ExchangeInput) {
  await prisma.$transaction(async (tx) => {
    await memberWrite(tx, viewer, tripId, { unsettled: true });
    const exchange = await findExchange(tx, tripId, exchangeId);
    if (exchange.version !== version) throw new DomainError("VERSION_CONFLICT");
    await tx.tripExchange.update({ where: { id: exchangeId }, data: { exchangedOn: dateOnly(input.exchangedOn), twdAmount: input.twdAmount, foreignAmountCents: input.foreignAmountCents, version: { increment: 1 } } });
    await recalculateCash(tx, tripId);
    await bumpTrip(tx, tripId);
  });
}

export async function deleteExchange(viewer: TripViewer, tripId: string, exchangeId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await memberWrite(tx, viewer, tripId, { unsettled: true });
    const exchange = await findExchange(tx, tripId, exchangeId);
    if (exchange.version !== version) throw new DomainError("VERSION_CONFLICT");
    const others = await tx.tripExchange.count({ where: { tripId, id: { not: exchangeId } } });
    if (others === 0 && await tx.tripExpense.count({ where: { tripId, method: "cash" } }) > 0) throw new DomainError("TRIP_EXCHANGE_IN_USE");
    await tx.tripExchange.delete({ where: { id: exchangeId } });
    await recalculateCash(tx, tripId);
    await bumpTrip(tx, tripId);
  });
}
