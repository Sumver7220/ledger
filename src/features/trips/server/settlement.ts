import { DomainError } from "@/shared/domain/errors";
import { prisma } from "@/shared/server/db/prisma";
import { takeWriteFault } from "@/shared/server/fault-injection";
import { dateOnly, memberWrite, type TripViewer, type Tx } from "./access";
import { tripDebts } from "./postings";

export async function settleOpenDebts(tx: Tx, tripId: string, settledOn: Date, ledgerIds?: string[]) {
  for (const item of await tripDebts(tx, tripId, ledgerIds)) {
    if (item.remainingAmount <= 0) continue;
    const settlement = await tx.settlement.create({ data: { ledgerId: item.ledgerId, debtId: item.debt.id, settledOn, amount: item.remainingAmount, createdVia: "web" } });
    await tx.tripSettlement.create({ data: { tripId, settlementId: settlement.id } });
    await tx.debt.update({ where: { id: item.debt.id }, data: { version: { increment: 1 } } });
  }
}

export async function settleTrip(tx: Tx, viewer: TripViewer, tripId: string, settledOn: string) {
  const { trip } = await memberWrite(tx, viewer, tripId);
  if (trip.settledOn) throw new DomainError("TRIP_SETTLED");
  if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
  await settleOpenDebts(tx, tripId, dateOnly(settledOn));
  await tx.trip.update({ where: { id: tripId }, data: { settledOn: dateOnly(settledOn), version: { increment: 1 } } });
}

export async function unsettleTrip(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    const { trip } = await memberWrite(tx, viewer, tripId);
    if (!trip.settledOn) throw new DomainError("TRIP_NOT_SETTLED");
    const rows = await tx.tripSettlement.findMany({ where: { tripId }, include: { settlement: true } });
    await tx.settlement.deleteMany({ where: { id: { in: rows.map((row) => row.settlementId) } } });
    for (const debtId of new Set(rows.map((row) => row.settlement.debtId))) await tx.debt.update({ where: { id: debtId }, data: { version: { increment: 1 } } });
    await tx.trip.update({ where: { id: tripId }, data: { settledOn: null, version: { increment: 1 } } });
  });
}
