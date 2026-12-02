import type { Category } from "@/generated/prisma/client";
import { prisma } from "@/server/db/prisma";
import { isCompleteOrder, nextSortOrder, orderedPaymentMethods, type OrderList, type PaymentMethodValue } from "@/domain/display-order";

/** 分類與付款來源一律依使用者排的順序列出，同值時依名稱。 */
export const displayOrder = [{ sortOrder: "asc" }, { name: "asc" }] as const satisfies Array<Record<string, "asc">>;

// 設定頁與分類 API 共用的分類輸出（含子類別所屬的大類）。
export function toCategoryView(item: Category) {
  return { categoryId: item.id, name: item.name, kind: item.kind, parentCategoryId: item.parentId, archived: !!item.archivedAt, archivedAt: item.archivedAt, version: item.version };
}

export type LedgerDefaultsInput = {
  defaultCategoryId: string | null;
  defaultPaymentMethod: "cash" | "credit_card" | "line_pay" | "bank_transfer" | "other" | null;
  defaultPaymentSourceId: string | null;
};

export async function getSettingsView(ledgerId: string) {
  const [categories, paymentSources, ledger] = await Promise.all([
    prisma.category.findMany({ where: { ledgerId }, orderBy: [{ kind: "asc" }, ...displayOrder] }),
    prisma.paymentSource.findMany({ where: { ledgerId }, orderBy: [...displayOrder] }),
    prisma.ledger.findUnique({ where: { id: ledgerId }, include: { defaultCategory: { include: { parent: true } }, defaultPaymentSource: true } }),
  ]);

  return {
    ledgerVersion: ledger?.version ?? 1,
    defaults: {
      category: ledger?.defaultCategory ? { categoryId: ledger.defaultCategory.id, name: ledger.defaultCategory.name, kind: ledger.defaultCategory.kind, archived: !!ledger.defaultCategory.archivedAt, parentName: ledger.defaultCategory.parent?.name ?? null } : null,
      paymentMethod: ledger?.defaultPaymentMethod ?? null,
      paymentSource: ledger?.defaultPaymentSource ? { paymentSourceId: ledger.defaultPaymentSource.id, name: ledger.defaultPaymentSource.name, archived: !!ledger.defaultPaymentSource.archivedAt } : null,
    },
    paymentMethodOrder: orderedPaymentMethods(ledger?.paymentMethodOrder ?? []),
    categories: categories.map(toCategoryView),
    paymentSources: paymentSources.map((item) => ({ paymentSourceId: item.id, name: item.name, sourceType: item.sourceType, archived: !!item.archivedAt, version: item.version })),
  };
}

export async function updateLedgerDefaults(ledgerId: string, version: number, input: LedgerDefaultsInput) {
  return prisma.$transaction(async (tx) => {
    const ledger = await tx.ledger.findUnique({ where: { id: ledgerId } });
    if (!ledger || ledger.version !== version) return "VERSION_CONFLICT" as const;

    if (input.defaultCategoryId) {
      const category = await tx.category.findFirst({ where: { id: input.defaultCategoryId, ledgerId, kind: "expense", archivedAt: null } });
      if (!category) return "DEFAULTS_UNAVAILABLE" as const;
    }
    if (input.defaultPaymentSourceId) {
      const source = await tx.paymentSource.findFirst({ where: { id: input.defaultPaymentSourceId, ledgerId, archivedAt: null } });
      if (!source) return "DEFAULTS_UNAVAILABLE" as const;
    }

    const updated = await tx.ledger.updateMany({
      where: { id: ledgerId, version },
      data: {
        defaultCategoryId: input.defaultCategoryId,
        defaultPaymentMethod: input.defaultPaymentMethod,
        defaultPaymentSourceId: input.defaultPaymentSourceId,
        version: { increment: 1 },
      },
    });
    return updated.count === 1 ? "UPDATED" as const : "VERSION_CONFLICT" as const;
  });
}

export async function renameCategory(categoryId: string, name: string) {
  return prisma.category.update({ where: { id: categoryId }, data: { name, version: { increment: 1 } } });
}

// 封存大類時，底下使用中的子類別一起封存；預設分類若是其中之一也一併清除。
export async function archiveCategory(ledgerId: string, categoryId: string) {
  return prisma.$transaction(async (tx) => {
    const archivedAt = new Date();
    const children = await tx.category.findMany({ where: { ledgerId, parentId: categoryId, archivedAt: null }, select: { id: true } });
    const affected = [categoryId, ...children.map((child) => child.id)];
    await tx.ledger.updateMany({ where: { id: ledgerId, defaultCategoryId: { in: affected } }, data: { defaultCategoryId: null, version: { increment: 1 } } });
    if (children.length) await tx.category.updateMany({ where: { ledgerId, id: { in: children.map((child) => child.id) } }, data: { archivedAt, version: { increment: 1 } } });
    return tx.category.update({ where: { id: categoryId }, data: { archivedAt, version: { increment: 1 } } });
  });
}

export async function updatePaymentSource(
  ledgerId: string,
  paymentSourceId: string,
  input: { name?: string; archive?: boolean },
) {
  return prisma.$transaction(async (tx) => {
    if (input.archive) {
      await tx.ledger.updateMany({ where: { id: ledgerId, defaultPaymentSourceId: paymentSourceId }, data: { defaultPaymentSourceId: null, version: { increment: 1 } } });
    }
    return tx.paymentSource.update({
      where: { id: paymentSourceId },
      // archive 為 false 表示恢復；封存時清掉的預設值不會跟著回來。
      data: { name: input.name, archivedAt: input.archive === undefined ? undefined : input.archive ? new Date() : null, version: { increment: 1 } },
    });
  });
}

/** 新分類排在同一層（同類型的大類，或同一大類的子類別）的最後面。 */
export async function nextCategorySortOrder(ledgerId: string, kind: Category["kind"], parentId: string | null) {
  const siblings = await prisma.category.findMany({ where: { ledgerId, kind, parentId }, select: { sortOrder: true } });
  return nextSortOrder(siblings.map((item) => item.sortOrder));
}

export async function nextPaymentSourceSortOrder(ledgerId: string) {
  const sources = await prisma.paymentSource.findMany({ where: { ledgerId }, select: { sortOrder: true } });
  return nextSortOrder(sources.map((item) => item.sortOrder));
}

/**
 * 整份清單一次換成新順序。分類送的是該類型所有使用中的分類（大類後面接它的子類別），
 * 只比較同一層的前後，所以直接用清單位置當排序值。已封存的項目保留原本的值。
 */
export async function saveDisplayOrder(ledgerId: string, list: OrderList, ids: string[]) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT ledger_id FROM ledgers WHERE ledger_id = ${ledgerId}::uuid FOR UPDATE`;
    if (list === "payment_methods") {
      if (!isCompleteOrder(orderedPaymentMethods([]), ids)) return "ORDER_MISMATCH" as const;
      await tx.ledger.update({ where: { id: ledgerId }, data: { paymentMethodOrder: ids as PaymentMethodValue[] } });
      return "UPDATED" as const;
    }
    const active = list === "payment_sources"
      ? await tx.paymentSource.findMany({ where: { ledgerId, archivedAt: null }, select: { id: true } })
      : await tx.category.findMany({ where: { ledgerId, kind: list === "expense_categories" ? "expense" : "income", archivedAt: null }, select: { id: true } });
    if (!isCompleteOrder(active.map((item) => item.id), ids)) return "ORDER_MISMATCH" as const;
    for (const [sortOrder, id] of ids.entries()) {
      if (list === "payment_sources") await tx.paymentSource.update({ where: { id }, data: { sortOrder } });
      else await tx.category.update({ where: { id }, data: { sortOrder } });
    }
    return "UPDATED" as const;
  });
}
