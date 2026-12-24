import { DomainError } from "@/shared/domain/errors";
import { ensureLedgerForUser } from "@/shared/server/access/ledger-context";
import { findPartnerUserId } from "@/shared/server/access/partner-lookup";
import { now } from "@/shared/server/clock";
import { prisma } from "@/shared/server/db/prisma";
import { takeWriteFault } from "@/shared/server/fault-injection";
import { resolveCounterparty, type CounterpartyInput } from "@/features/debts/server/counterparties";
import { type TripCategory } from "@/features/trips/domain/trip-math";
import { accessTrip, bumpTrip, lockTrip, ownerWrite, type TripViewer, type Tx } from "./access";
import { defaultMapping, writeMapping } from "./category-mapping";
import { loadPostingContext, syncExpensePostings, tripDebts } from "./postings";
import { settleOpenDebts } from "./settlement";

export async function inviteCompanion(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    const trip = await ownerWrite(tx, viewer, tripId);
    if (trip.member) throw new DomainError("TRIP_ALREADY_INVITED");
    const partnerUserId = await findPartnerUserId(viewer.userId);
    if (!partnerUserId) throw new DomainError("TRIP_INVITE_NOT_PARTNER");
    const partnerLedger = await ensureLedgerForUser(partnerUserId);
    await tx.tripMember.create({ data: { tripId, userId: partnerUserId, ledgerId: partnerLedger.id, status: "invited", invitedAt: now() } });
    await bumpTrip(tx, tripId);
  });
}

export async function cancelInvitation(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    const trip = await ownerWrite(tx, viewer, tripId);
    if (trip.member?.status !== "invited") throw new DomainError("TRIP_INVITE_NOT_FOUND");
    await tx.tripMember.delete({ where: { tripId } });
    await bumpTrip(tx, tripId);
  });
}

async function pendingInvitation(tx: Tx, viewer: TripViewer, tripId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new DomainError("TRIP_INVITE_NOT_FOUND");
  await lockTrip(tx, tripId);
  const member = await tx.tripMember.findUnique({ where: { tripId } });
  if (!member || member.ledgerId !== viewer.ledgerId || member.status !== "invited") throw new DomainError("TRIP_INVITE_NOT_FOUND");
  return member;
}

export type AcceptInput = { counterparty: CounterpartyInput; categoryMapping?: ReadonlyArray<{ tripCategory: TripCategory; categoryId: string }> };

/** 接受邀請：設定對象與分類對應，旅行既有支出全部補記進自己的帳本；已結清時一併補上結清。 */
export async function acceptInvitation(tx: Tx, viewer: TripViewer, tripId: string, input: AcceptInput) {
  await pendingInvitation(tx, viewer, tripId);
  const counterpartyId = await resolveCounterparty(tx, viewer.ledgerId, input.counterparty);
  await writeMapping(tx, tripId, viewer.ledgerId, await defaultMapping(tx, viewer.ledgerId, input.categoryMapping));
  await tx.tripMember.update({ where: { tripId }, data: { status: "joined", counterpartyId, joinedAt: now() } });
  const context = await loadPostingContext(tx, tripId);
  const expenses = await tx.tripExpense.findMany({ where: { tripId }, orderBy: [{ spentOn: "asc" }, { createdAt: "asc" }], select: { id: true } });
  for (const expense of expenses) {
    if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
    await syncExpensePostings(tx, context, expense.id);
  }
  const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
  if (trip.settledOn) await settleOpenDebts(tx, tripId, trip.settledOn, [viewer.ledgerId]);
  await bumpTrip(tx, tripId);
}

export async function declineInvitation(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    await pendingInvitation(tx, viewer, tripId);
    await tx.tripMember.delete({ where: { tripId } });
    await bumpTrip(tx, tripId);
  });
}

/** 同行的人離開旅行：紀錄與往來留在自己帳本，只是不再屬於旅行。 */
async function detachCompanion(tx: Tx, tripId: string, ledgerId: string) {
  await tx.tripPosting.deleteMany({ where: { ledgerId, expense: { tripId } } });
  await tx.tripCategoryMapping.deleteMany({ where: { tripId, ledgerId } });
  await tx.tripMember.delete({ where: { tripId } });
  await bumpTrip(tx, tripId);
}

export async function leaveTrip(viewer: TripViewer, tripId: string) {
  await prisma.$transaction(async (tx) => {
    await lockTrip(tx, tripId);
    const { trip, role } = await accessTrip(tx, viewer, tripId);
    if (role !== "companion" || trip.member?.status !== "joined") throw new DomainError("TRIP_NOT_FOUND");
    if ((await tripDebts(tx, tripId, [viewer.ledgerId])).some((item) => item.remainingAmount > 0)) throw new DomainError("TRIP_UNSETTLED");
    await detachCompanion(tx, tripId, viewer.ledgerId);
  });
}

/** 解除互相查看時，兩人之間的旅行（不論誰建立）都讓同行的人退出；未結清的往來保留。 */
export async function detachTripsBetween(tx: Tx, userIds: [string, string]) {
  const ledgers = await tx.ledger.findMany({ where: { ownerUserId: { in: userIds } }, select: { id: true, ownerUserId: true } });
  const members = await tx.tripMember.findMany({ where: { userId: { in: userIds }, trip: { ownerLedgerId: { in: ledgers.map((item) => item.id) } } } });
  for (const member of members) {
    await lockTrip(tx, member.tripId);
    await detachCompanion(tx, member.tripId, member.ledgerId);
  }
}
