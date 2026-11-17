export function ledgerTotals(input: { income: number; grossExpense: number; refunds: number }) {
  const expense = input.grossExpense - input.refunds;
  return {
    grossExpense: input.grossExpense,
    refunds: input.refunds,
    expense,
    income: input.income,
    net: input.income - expense,
    refundExceedsExpense: expense < 0,
  };
}
