import { prisma } from "@/shared/server/db/prisma";
import { isCompleteOrder, orderedPaymentMethods, type OrderList, type PaymentMethodValue } from "@/shared/domain/display-order";
import { toCategoryView } from "./categories";
import { toPaymentSourceView } from "./payment-sources";

/** 分類與付款來源一律依使用者排的順序列出，同值時依名稱。 */
export const displayOrder = [{ sortOrder: "asc" }, { name: "asc" }] as const satisfies Array<Record<string, "asc">>;

export type LedgerDefaultsInput = {
  defaultCategoryId: string | null;
  defaultPaymentMethod: PaymentMethodValue | null;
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
    paymentSources: paymentSources.map(toPaymentSourceView),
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
