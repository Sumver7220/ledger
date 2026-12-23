type RefundLike = { id?: string; amount: number };

export function refundableTotal(kind: string, amount: number, paymentTotal: number | null): number {
  if (kind === "paid_by_other") return 0;
  return kind === "split_payment" ? paymentTotal ?? 0 : amount;
}

export function remainingRefundable(
  total: number,
  refunds: RefundLike[],
  excludingRefundId?: string,
): number {
  return total - refunds.reduce(
    (sum, refund) => sum + (refund.id === excludingRefundId ? 0 : refund.amount),
    0,
  );
}

export function refundMonth(date: Date): string {
  return date.toISOString().slice(0, 7);
}
