import { DomainError } from "@/shared/domain/errors";
import { prisma } from "@/shared/server/db/prisma";
import { TRIP_CATEGORIES, TRIP_CATEGORY_NAMES, type TripCategory } from "@/features/trips/domain/trip-math";
import { accessTrip, lockTrip, type TripViewer, type Tx } from "./access";

/** 旅行分類預設對應到同名支出分類，沒有同名時用記帳預設分類。 */
export async function defaultMapping(tx: Tx, ledgerId: string, overrides: ReadonlyArray<{ tripCategory: TripCategory; categoryId: string }> = []) {
  const ledger = await tx.ledger.findUniqueOrThrow({ where: { id: ledgerId } });
  const categories = await tx.category.findMany({ where: { ledgerId, kind: "expense", archivedAt: null }, orderBy: { createdAt: "asc" } });
  const fallback = categories.find((item) => item.id === ledger.defaultCategoryId) ?? categories[0];
  const result = new Map<TripCategory, string>();
  for (const tripCategory of TRIP_CATEGORIES) {
    const same = categories.find((item) => item.name === TRIP_CATEGORY_NAMES[tripCategory]);
    const chosen = same ?? fallback;
    if (!chosen) throw new DomainError("DEFAULTS_UNAVAILABLE");
    result.set(tripCategory, chosen.id);
  }
  for (const item of overrides) {
    if (!categories.some((category) => category.id === item.categoryId)) throw new DomainError("CATEGORY_UNAVAILABLE");
    result.set(item.tripCategory, item.categoryId);
  }
  return result;
}

export async function writeMapping(tx: Tx, tripId: string, ledgerId: string, mapping: Map<TripCategory, string>) {
  await tx.tripCategoryMapping.deleteMany({ where: { tripId, ledgerId } });
  await tx.tripCategoryMapping.createMany({ data: [...mapping.entries()].map(([tripCategory, categoryId]) => ({ tripId, ledgerId, tripCategory, categoryId })) });
}

export async function setCategoryMapping(viewer: TripViewer, tripId: string, items: ReadonlyArray<{ tripCategory: TripCategory; categoryId: string }>) {
  await prisma.$transaction(async (tx) => {
    await lockTrip(tx, tripId);
    const { trip, role } = await accessTrip(tx, viewer, tripId);
    if (role === "companion" && trip.member?.status !== "joined") throw new DomainError("TRIP_NOT_FOUND");
    for (const item of items) {
      const category = await tx.category.findFirst({ where: { id: item.categoryId, ledgerId: viewer.ledgerId, kind: "expense", archivedAt: null } });
      if (!category) throw new DomainError("CATEGORY_UNAVAILABLE");
      await tx.tripCategoryMapping.update({ where: { tripId_ledgerId_tripCategory: { tripId, ledgerId: viewer.ledgerId, tripCategory: item.tripCategory } }, data: { categoryId: category.id } });
      // 已記進自己帳本的旅行紀錄跟著改分類。
      const postings = await tx.tripPosting.findMany({ where: { ledgerId: viewer.ledgerId, expense: { tripId, tripCategory: item.tripCategory } } });
      for (const posting of postings) {
        await tx.transaction.update({ where: { id: posting.transactionId }, data: { categoryId: category.id, version: { increment: 1 } } });
      }
    }
  });
}
