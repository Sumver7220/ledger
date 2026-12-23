import { prisma } from "@/shared/server/db/prisma";
import { monthRange } from "@/shared/server/access/ledger-context";
import { previousMonth } from "./budget-status";
import { DomainError } from "@/shared/domain/errors";

export type SaveMonthlyBudgetInput = {
  totalBudget: number | null;
  categoryBudgets: Array<{ categoryId: string; amount: number }>;
  expectedIncome: number | null;
};

export async function saveMonthlyBudget(
  ledgerId: string,
  monthStart: Date,
  version: number,
  input: SaveMonthlyBudgetInput,
) {
  const availableCategories = await prisma.category.findMany({
    where: {
      ledgerId,
      id: { in: input.categoryBudgets.map((item) => item.categoryId) },
      kind: "expense",
      // 預算只設在大類；子類別的支出併入大類計算。
      parentId: null,
      archivedAt: null,
    },
    select: { id: true },
  });
  if (availableCategories.length !== input.categoryBudgets.length) {
    return { error: { code: "CATEGORY_UNAVAILABLE", status: 422, message: "分類不可用" } } as const;
  }

  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.monthlyBudget.findUnique({ where: { ledgerId_month: { ledgerId, month: monthStart } } });
      if ((existing?.version ?? 0) !== version) throw new DomainError("VERSION_CONFLICT");
      let budgetId: string;
      if (!existing) {
        const created = await tx.monthlyBudget.create({
          data: { ledgerId, month: monthStart, totalBudget: input.totalBudget, expectedIncome: input.expectedIncome },
        });
        budgetId = created.id;
      } else {
        const updated = await tx.monthlyBudget.updateMany({
          where: { id: existing.id, version },
          data: { totalBudget: input.totalBudget, expectedIncome: input.expectedIncome, version: { increment: 1 } },
        });
        if (updated.count !== 1) throw new DomainError("VERSION_CONFLICT");
        budgetId = existing.id;
        await tx.categoryBudget.deleteMany({ where: { budgetId } });
      }
      if (input.categoryBudgets.length) {
        await tx.categoryBudget.createMany({
          data: input.categoryBudgets.map((item) => ({ ledgerId, budgetId, ...item })),
        });
      }
    });
    return { saved: true } as const;
  } catch (error) {
    if (error instanceof DomainError && error.code === "VERSION_CONFLICT") {
      return { error: { code: "VERSION_CONFLICT", status: 409, message: "資料已被其他入口更新" } } as const;
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return { error: { code: "VERSION_CONFLICT", status: 409, message: "資料已被其他入口更新" } } as const;
    }
    throw error;
  }
}

export async function copyPreviousBudget(ledgerId: string, month: string) {
  const targetRange = monthRange(month);
  const previous = previousMonth(month);
  const sourceRange = monthRange(previous);
  if (!targetRange || !sourceRange) {
    return { error: { code: "MONTH_INVALID", status: 422, message: "月份不正確" } } as const;
  }
  const [target, source] = await Promise.all([
    prisma.monthlyBudget.findUnique({ where: { ledgerId_month: { ledgerId, month: targetRange.start } } }),
    prisma.monthlyBudget.findUnique({ where: { ledgerId_month: { ledgerId, month: sourceRange.start } }, include: { categoryBudgets: { include: { category: true } } } }),
  ]);
  if (target) return { error: { code: "BUDGET_ALREADY_EXISTS", status: 409, message: "該月份已有預算設定" } } as const;
  if (!source || (source.totalBudget === null && source.expectedIncome === null && source.categoryBudgets.length === 0)) {
    return { error: { code: "NO_PREVIOUS_BUDGET", status: 409, message: "上月沒有可複製的預算" } } as const;
  }
  try {
    await prisma.$transaction(async (tx) => {
      const copiedBudget = await tx.monthlyBudget.create({ data: {
        ledgerId,
        month: targetRange.start,
        totalBudget: source.totalBudget,
        expectedIncome: source.expectedIncome,
      } });
      const copiedCategories = source.categoryBudgets.filter((item) => !item.category.archivedAt);
      if (copiedCategories.length) {
        await tx.categoryBudget.createMany({ data: copiedCategories.map((item) => ({
          ledgerId,
          budgetId: copiedBudget.id,
          categoryId: item.categoryId,
          amount: item.amount,
        })) });
      }
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return { error: { code: "BUDGET_ALREADY_EXISTS", status: 409, message: "該月份已有預算設定" } } as const;
    }
    throw error;
  }
  return { copied: true } as const;
}
