type SettlementAmount = { amount: number };
type RefundOffsetAmount = { offsetAmount: number };

export function debtBalance(
  originalAmount: number,
  settlements: SettlementAmount[],
  allocations: RefundOffsetAmount[],
) {
  const settledAmount = settlements.reduce((sum, item) => sum + item.amount, 0);
  const refundOffsetAmount = allocations.reduce((sum, item) => sum + item.offsetAmount, 0);
  return {
    settledAmount,
    refundOffsetAmount,
    remainingAmount: Math.max(0, originalAmount - settledAmount - refundOffsetAmount),
  };
}
