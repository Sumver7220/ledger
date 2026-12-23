import { DomainError } from "@/shared/domain/errors";
type RefundDebt = {
  id: string;
  direction: string;
  originalAmount: number;
  counterpartyId: string;
  counterparty: { name: string };
  allocations: Array<{ refundId: string; amount: number; offsetAmount: number }>;
  settlements: Array<{ amount: number }>;
};

type RefundAllocation = { debtId: string; amount: number };

export function planRefundAllocations<Debt extends RefundDebt>(
  debts: Debt[],
  allocations: RefundAllocation[],
  excludingRefundId?: string,
) {
  if (new Set(allocations.map((item) => item.debtId)).size !== allocations.length) {
    throw new DomainError("REFUND_ALLOCATION_MISMATCH");
  }
  const debtById = new Map(debts.map((debt) => [debt.id, debt]));
  return allocations.map((allocation) => {
    const debt = debtById.get(allocation.debtId);
    if (!debt || debt.direction !== "advanced") throw new DomainError("REFUND_ALLOCATION_DEBT_INVALID");
    const prior = debt.allocations.filter((item) => item.refundId !== excludingRefundId);
    if (prior.reduce((sum, item) => sum + item.amount, 0) + allocation.amount > debt.originalAmount) {
      throw new DomainError("REFUND_ALLOCATION_EXCEEDS_SHARE");
    }
    const offsetUsed = prior.reduce((sum, item) => sum + item.offsetAmount, 0);
    const settled = debt.settlements.reduce((sum, item) => sum + item.amount, 0);
    const offsetAmount = Math.min(allocation.amount, Math.max(0, debt.originalAmount - settled - offsetUsed));
    return { debt, amount: allocation.amount, offsetAmount, overpaidAmount: allocation.amount - offsetAmount };
  });
}
