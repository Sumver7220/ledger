import { DomainError } from "@/shared/domain/errors";
import { prisma } from "@/shared/server/db/prisma";
import { resolveCounterparty, type CounterpartyInput } from "@/features/debts/server/counterparties";
import { dateOnly, isoDate, memberWrite, ownerWrite, type TripViewer, type Tx } from "./access";
import { defaultMapping, writeMapping } from "./category-mapping";
import { loadPostingContext, syncExpensePostings, tripDebts } from "./postings";

export type CreateTripInput = { name: string; startDate: string; endDate: string; currency: string; companion: CounterpartyInput; cashPaymentSourceId?: string };

export async function createTrip(tx: Tx, viewer: TripViewer, input: CreateTripInput) {
  if (input.endDate < input.startDate) throw new DomainError("TRIP_DATES_INVALID");
  let cashPaymentSourceId: string | null = null;
  if (input.cashPaymentSourceId) {
    const source = await tx.paymentSource.findFirst({ where: { id: input.cashPaymentSourceId, ledgerId: viewer.ledgerId, archivedAt: null } });
    if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
    cashPaymentSourceId = source.id;
  } else {
    const cash = await tx.paymentSource.findFirst({ where: { ledgerId: viewer.ledgerId, archivedAt: null, sourceType: "cash" }, orderBy: { createdAt: "asc" } });
    cashPaymentSourceId = cash?.id ?? null;
  }
  const companionCounterpartyId = await resolveCounterparty(tx, viewer.ledgerId, input.companion);
  const mapping = await defaultMapping(tx, viewer.ledgerId);
  const trip = await tx.trip.create({ data: {
    ownerLedgerId: viewer.ledgerId,
    name: input.name,
    startDate: dateOnly(input.startDate),
    endDate: dateOnly(input.endDate),
    currency: input.currency,
    companionCounterpartyId,
    cashPaymentSourceId,
  } });
  await writeMapping(tx, trip.id, viewer.ledgerId, mapping);
  return trip.id;
}

export type EditTripInput = { name?: string; startDate?: string; endDate?: string; cashPaymentSourceId?: string };

export async function editTrip(viewer: TripViewer, tripId: string, version: number, input: EditTripInput) {
  await prisma.$transaction(async (tx) => {
    const { trip, role } = await memberWrite(tx, viewer, tripId, { version });
    const startDate = input.startDate ?? isoDate(trip.startDate);
    const endDate = input.endDate ?? isoDate(trip.endDate);
    if (endDate < startDate) throw new DomainError("TRIP_DATES_INVALID");
    let cashPaymentSourceId = trip.cashPaymentSourceId;
    if (input.cashPaymentSourceId && input.cashPaymentSourceId !== trip.cashPaymentSourceId) {
      // 現金錢包掛在建立者的帳本，只有建立者可以換。
      if (role !== "owner") throw new DomainError("TRIP_READ_ONLY");
      const source = await tx.paymentSource.findFirst({ where: { id: input.cashPaymentSourceId, ledgerId: trip.ownerLedgerId, archivedAt: null } });
      if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
      cashPaymentSourceId = source.id;
    }
    await tx.trip.update({ where: { id: tripId }, data: {
      name: input.name ?? trip.name,
      startDate: dateOnly(startDate),
      endDate: dateOnly(endDate),
      cashPaymentSourceId,
      version: { increment: 1 },
    } });
    if (cashPaymentSourceId !== trip.cashPaymentSourceId) {
      const context = await loadPostingContext(tx, tripId);
      const cashExpenses = await tx.tripExpense.findMany({ where: { tripId, method: "cash" }, select: { id: true } });
      for (const expense of cashExpenses) await syncExpensePostings(tx, context, expense.id);
    }
  });
}

export async function deleteTrip(viewer: TripViewer, tripId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await ownerWrite(tx, viewer, tripId, { version });
    if ((await tripDebts(tx, tripId)).some((item) => item.remainingAmount > 0)) throw new DomainError("TRIP_UNSETTLED");
    // 紀錄、往來與結清都保留，只刪旅行本身（trip_* 列以 cascade 刪除）。
    await tx.trip.delete({ where: { id: tripId } });
  });
}
