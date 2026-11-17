import type { Category } from "@/generated/prisma/client";
import { prisma } from "@/server/db/prisma";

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
    prisma.category.findMany({ where: { ledgerId }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
    prisma.paymentSource.findMany({ where: { ledgerId }, orderBy: { name: "asc" } }),
    prisma.ledger.findUnique({ where: { id: ledgerId }, include: { defaultCategory: { include: { parent: true } }, defaultPaymentSource: true } }),
  ]);

  return {
    ledgerVersion: ledger?.version ?? 1,
    defaults: {
      category: ledger?.defaultCategory ? { categoryId: ledger.defaultCategory.id, name: ledger.defaultCategory.name, kind: ledger.defaultCategory.kind, archived: !!ledger.defaultCategory.archivedAt, parentName: ledger.defaultCategory.parent?.name ?? null } : null,
      paymentMethod: ledger?.defaultPaymentMethod ?? null,
      paymentSource: ledger?.defaultPaymentSource ? { paymentSourceId: ledger.defaultPaymentSource.id, name: ledger.defaultPaymentSource.name, archived: !!ledger.defaultPaymentSource.archivedAt } : null,
    },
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
