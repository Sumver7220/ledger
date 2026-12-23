import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/shared/domain/errors";
import { prisma } from "@/shared/server/db/prisma";

// 旅行的讀寫權限；所有旅行寫入都從這裡取得鎖定後的旅行。

export type Tx = Prisma.TransactionClient;
export type TripViewer = { userId: string; ledgerId: string };

export const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);
export const isoDate = (value: Date) => value.toISOString().slice(0, 10);

export async function lockTrip(tx: Tx, tripId: string) {
  await tx.$queryRaw`SELECT trip_id FROM trips WHERE trip_id = ${tripId}::uuid FOR UPDATE`;
}

/** 建立者或成員（含等待回覆）才看得到；其他人一律當作不存在。 */
export async function accessTrip(client: Tx | typeof prisma, viewer: TripViewer, tripId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new DomainError("TRIP_NOT_FOUND");
  const trip = await client.trip.findUnique({ where: { id: tripId }, include: { member: true } });
  if (!trip) throw new DomainError("TRIP_NOT_FOUND");
  if (trip.ownerLedgerId === viewer.ledgerId) return { trip, role: "owner" as const };
  if (trip.member && trip.member.ledgerId === viewer.ledgerId) return { trip, role: "companion" as const };
  throw new DomainError("TRIP_NOT_FOUND");
}

type WriteOptions = { unsettled?: boolean; version?: number };

/** 成員（建立者與已加入的同行的人）的寫入：鎖住旅行、檢查身分、版本與結清狀態。 */
export async function memberWrite(tx: Tx, viewer: TripViewer, tripId: string, options: WriteOptions = {}) {
  await accessTrip(tx, viewer, tripId);
  await lockTrip(tx, tripId);
  const access = await accessTrip(tx, viewer, tripId);
  if (access.role === "companion" && access.trip.member?.status !== "joined") throw new DomainError("TRIP_NOT_JOINED");
  if (options.version !== undefined && access.trip.version !== options.version) throw new DomainError("VERSION_CONFLICT");
  if (options.unsettled && access.trip.settledOn) throw new DomainError("TRIP_SETTLED");
  return access;
}

/** 建立者專用的寫入：邀請、現金付款來源與刪除旅行。 */
export async function ownerWrite(tx: Tx, viewer: TripViewer, tripId: string, options: WriteOptions = {}) {
  const access = await memberWrite(tx, viewer, tripId, options);
  if (access.role !== "owner") throw new DomainError("TRIP_READ_ONLY");
  return access.trip;
}

export async function bumpTrip(tx: Tx, tripId: string) {
  await tx.trip.update({ where: { id: tripId }, data: { version: { increment: 1 } } });
}
