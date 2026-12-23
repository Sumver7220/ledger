type BudgetTransaction = { kind: string; amount: number; categoryId: string | null };
type BudgetRefund = { selfAmount: number; transaction: { kind: string; categoryId: string | null } };

// 預算 0 代表本月不該花：沒有使用比例，有任何淨支出就滿格並全額超支（003 FR-003）。
export function budgetLine(budgetAmount: number | null, used: number, refunds: number) {
  const usageRatio = budgetAmount === null || budgetAmount === 0 ? null : Math.round((used / budgetAmount) * 1000) / 10;
  const progressPercent = budgetAmount === null ? null
    : budgetAmount === 0 ? (used > 0 ? 100 : 0)
    : Math.max(0, Math.min(100, usageRatio!));
  return {
    budgetAmount,
    used,
    refunds,
    usageRatio,
    progressPercent,
    overspentAmount: budgetAmount === null ? null : Math.max(0, used - budgetAmount),
    remaining: budgetAmount === null ? null : budgetAmount - used,
    netNegative: used < 0,
  };
}

export function summarizeBudgetUsage(transactions: BudgetTransaction[], refunds: BudgetRefund[]) {
  let grossExpense = 0;
  let actualIncome = 0;
  const usedByCategory = new Map<string, number>();
  for (const transaction of transactions) {
    if (transaction.kind === "income") {
      actualIncome += transaction.amount;
      continue;
    }
    grossExpense += transaction.amount;
    if (transaction.categoryId) {
      usedByCategory.set(transaction.categoryId, (usedByCategory.get(transaction.categoryId) ?? 0) + transaction.amount);
    }
  }

  let totalRefunds = 0;
  const refundsByCategory = new Map<string, number>();
  for (const refund of refunds) {
    if (refund.transaction.kind !== "expense" && refund.transaction.kind !== "split_payment") continue;
    totalRefunds += refund.selfAmount;
    const categoryId = refund.transaction.categoryId;
    if (categoryId) refundsByCategory.set(categoryId, (refundsByCategory.get(categoryId) ?? 0) + refund.selfAmount);
  }
  return { grossExpense, actualIncome, totalRefunds, usedByCategory, refundsByCategory };
}

export function categoryBudgetsExceedTotal(categorySum: number, totalBudget: number | null | undefined): boolean {
  return totalBudget !== null && totalBudget !== undefined && categorySum > totalBudget;
}
