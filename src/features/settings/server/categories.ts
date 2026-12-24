import type { Category } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { nextSortOrder } from "@/shared/domain/display-order";
import { checkVersion } from "@/shared/server/http/version";

// 設定頁與分類 API 共用的分類輸出（含子類別所屬的大類）。
export function toCategoryView(item: Category) {
  return { categoryId: item.id, name: item.name, kind: item.kind, parentCategoryId: item.parentId, archived: !!item.archivedAt, archivedAt: item.archivedAt, version: item.version };
}

/** 新分類排在同一層（同類型的大類，或同一大類的子類別）的最後面。 */
async function nextCategorySortOrder(ledgerId: string, kind: Category["kind"], parentId: string | null) {
  const siblings = await prisma.category.findMany({ where: { ledgerId, kind, parentId }, select: { sortOrder: true } });
  return nextSortOrder(siblings.map((item) => item.sortOrder));
}

export async function createCategory(ledgerId: string, input: { name: string; kind: Category["kind"]; parentCategoryId?: string | null }) {
  const { name, kind } = input;
  const parentId = input.parentCategoryId ?? null;
  // 子類別只有一層：父分類必須是同類型、使用中的大類。
  if (parentId) {
    const parent = await prisma.category.findFirst({ where: { id: parentId, ledgerId, kind, parentId: null, archivedAt: null } });
    if (!parent) throw new DomainError("CATEGORY_PARENT_INVALID");
  }
  const sortOrder = await nextCategorySortOrder(ledgerId, kind, parentId);
  return prisma.category.create({ data: { ledgerId, name, kind, parentId, sortOrder } });
}

/** 找出要改名的分類，並確認版本。 */
export async function findCategoryToRename(ledgerId: string, categoryId: string, version: number | null) {
  const category = await prisma.category.findFirst({ where: { id: categoryId, ledgerId } });
  if (!category) throw new DomainError("CATEGORY_NOT_FOUND");
  checkVersion(category.version, version);
  return category;
}

export async function renameCategory(categoryId: string, name: string) {
  return prisma.category.update({ where: { id: categoryId }, data: { name, version: { increment: 1 } } });
}

// 封存大類時，底下使用中的子類別一起封存；預設分類若是其中之一也一併清除。
export async function archiveCategory(ledgerId: string, categoryId: string, version: number | null) {
  const category = await prisma.category.findFirst({ where: { id: categoryId, ledgerId } });
  if (!category) throw new DomainError("CATEGORY_NOT_FOUND");
  if (category.archivedAt) throw new DomainError("CATEGORY_ALREADY_ARCHIVED");
  checkVersion(category.version, version);
  return prisma.$transaction(async (tx) => {
    const archivedAt = new Date();
    const children = await tx.category.findMany({ where: { ledgerId, parentId: categoryId, archivedAt: null }, select: { id: true } });
    const affected = [categoryId, ...children.map((child) => child.id)];
    await tx.ledger.updateMany({ where: { id: ledgerId, defaultCategoryId: { in: affected } }, data: { defaultCategoryId: null, version: { increment: 1 } } });
    if (children.length) await tx.category.updateMany({ where: { ledgerId, id: { in: children.map((child) => child.id) } }, data: { archivedAt, version: { increment: 1 } } });
    return tx.category.update({ where: { id: categoryId }, data: { archivedAt, version: { increment: 1 } } });
  });
}

/** 恢復封存的分類。封存時清掉的記帳預設值不會跟著回來。 */
export async function restoreCategory(ledgerId: string, categoryId: string, version: number | null) {
  const category = await prisma.category.findFirst({ where: { id: categoryId, ledgerId }, include: { parent: true } });
  if (!category) throw new DomainError("CATEGORY_NOT_FOUND");
  if (!category.archivedAt) throw new DomainError("CATEGORY_NOT_ARCHIVED");
  checkVersion(category.version, version);
  // 子類別要掛在使用中的大類底下，大類還在封存時請先恢復大類。
  if (category.parent?.archivedAt) throw new DomainError("CATEGORY_PARENT_ARCHIVED");
  return prisma.category.update({ where: { id: category.id }, data: { archivedAt: null, version: { increment: 1 } } });
}
