import { prisma } from "@/shared/server/db/prisma";
import { monthRange } from "@/shared/server/access/ledger-context";
import { budgetLine, categoryBudgetsExceedTotal, summarizeBudgetUsage } from "@/features/budgets/domain/budget-metrics";
import { displayOrder } from "@/features/settings/server/settings";

function previousMonth(month: string) {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function getBudgetStatus(ledgerId: string, month: string) {
  const range = monthRange(month);
  if (!range) return null;
  const previousRange = monthRange(previousMonth(month));
  if (!previousRange) return null;
  const [budget, previous, categories, transactions, refunds, installmentPeriods] = await Promise.all([
    prisma.monthlyBudget.findUnique({
      where: { ledgerId_month: { ledgerId, month: range.start } },
      include: { categoryBudgets: true },
    }),
    prisma.monthlyBudget.findUnique({
      where: { ledgerId_month: { ledgerId, month: previousRange.start } },
      include: { categoryBudgets: true },
    }),
    prisma.category.findMany({ where: { ledgerId, kind: "expense" }, orderBy: [...displayOrder] }),
    prisma.transaction.findMany({
      where: { ledgerId, transactionDate: { gte: range.start, lt: range.end }, kind: { in: ["income", "expense", "split_payment", "paid_by_other"] } },
      select: { kind: true, amount: true, categoryId: true },
    }),
    prisma.refund.findMany({
      where: { ledgerId, refundDate: { gte: range.start, lt: range.end } },
      include: { transaction: { select: { kind: true, categoryId: true } } },
    }),
    prisma.planPeriod.findMany({
      where: { ledgerId, periodMonth: range.start, status: "pending", plan: { kind: "installment" } },
      include: { plan: { select: { name: true } } },
      orderBy: [{ dueDate: "asc" }, { sequence: "asc" }],
    }),
  ]);
  const configured = !!budget && (budget.totalBudget !== null || budget.expectedIncome !== null || budget.categoryBudgets.length > 0);
  const categoryBudgets = new Map((budget?.categoryBudgets ?? []).map((item) => [item.categoryId, item.amount]));
  // 子類別的支出與退款併入所屬大類，預算只列大類。
  const parentOf = new Map(categories.map((item) => [item.id, item.parentId ?? item.id]));
  const toParent = (categoryId: string | null) => (categoryId ? parentOf.get(categoryId) ?? categoryId : null);
  const { grossExpense, actualIncome, totalRefunds, usedByCategory, refundsByCategory } = summarizeBudgetUsage(
    transactions.map((item) => ({ ...item, categoryId: toParent(item.categoryId) })),
    refunds.map((item) => ({ ...item, transaction: { ...item.transaction, categoryId: toParent(item.transaction.categoryId) } })),
  );
  const categoryIds = new Set([...categories.filter((item) => !item.parentId).map((item) => item.id), ...categoryBudgets.keys(), ...usedByCategory.keys(), ...refundsByCategory.keys()]);
  const categoryLines = [...categoryIds].flatMap((categoryId) => {
    const category = categories.find((item) => item.id === categoryId);
    if (!category) return [];
    const amount = categoryBudgets.get(categoryId) ?? null;
    const categoryRefunds = refundsByCategory.get(categoryId) ?? 0;
    const used = (usedByCategory.get(categoryId) ?? 0) - categoryRefunds;
    if (category.archivedAt && amount === null && used === 0 && categoryRefunds === 0) return [];
    return [{ category: { categoryId, name: category.name, kind: category.kind, archived: !!category.archivedAt }, ...budgetLine(amount, used, categoryRefunds) }];
  });
  const categoryBudgetSum = [...categoryBudgets.values()].reduce((sum, amount) => sum + amount, 0);
  return {
    month, configured, version: budget?.version ?? 0,
    total: budgetLine(budget?.totalBudget ?? null, grossExpense - totalRefunds, totalRefunds),
    categories: categoryLines,
    categoryBudgetSum,
    categorySumExceedsTotal: categoryBudgetsExceedTotal(categoryBudgetSum, budget?.totalBudget),
    expectedIncome: budget?.expectedIncome ?? null,
    actualIncome,
    upcomingInstallments: {
      amount: installmentPeriods.reduce((sum, period) => sum + period.plannedAmount, 0),
      periods: installmentPeriods.map((period) => ({
        planId: period.planId,
        planName: period.plan.name,
        sequence: period.sequence,
        periodMonth: period.periodMonth.toISOString().slice(0, 7),
        dueDate: period.dueDate.toISOString().slice(0, 10),
        plannedAmount: period.plannedAmount,
        status: period.status,
      })),
    },
    previousMonthCopyable: !configured && !!previous && (previous.totalBudget !== null || previous.expectedIncome !== null || previous.categoryBudgets.length > 0),
  };
}

export { previousMonth };
