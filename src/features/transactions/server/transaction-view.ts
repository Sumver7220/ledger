import type { Prisma } from "@/generated/prisma/client";
import { debtBalance } from "@/features/debts/domain/debt-balance";
import { refundableTotal } from "@/features/transactions/domain/refund-balance";

export const transactionView = {
  include: {
    category: { include: { parent: { select: { name: true } } } }, paymentSource: true,
    refunds: { include: { allocations: { include: { debt: { include: { counterparty: true } } } } } },
    statementRows: { select: { id: true } },
    sourcedDebts: { include: { counterparty: true, settlements: true, allocations: true }, orderBy: { createdAt: "asc" } },
    planPeriods: { include: { plan: true }, orderBy: { periodMonth: "asc" } },
    tripPosting: { select: { expense: { select: { id: true, trip: { select: { id: true, name: true } } } } } },
  },
} satisfies Prisma.TransactionDefaultArgs;

// sameNameIndexes 用 ledgerSameNameIndexes 取得；沒傳時一律當第一位。
export function toTransactionSummary(transaction: Prisma.TransactionGetPayload<typeof transactionView>, sameNameIndexes?: ReadonlyMap<string, number>) {
  const refundedTotal = transaction.refunds.reduce((sum, refund) => sum + refund.amount, 0);
  return {
    transactionId: transaction.id,
    kind: transaction.kind,
    transactionDate: transaction.transactionDate.toISOString().slice(0, 10),
    createdAt: transaction.createdAt.toISOString(),
    updatedAt: transaction.updatedAt.toISOString(),
    title: transaction.title,
    trip: transaction.tripPosting ? { tripId: transaction.tripPosting.expense.trip.id, name: transaction.tripPosting.expense.trip.name, expenseId: transaction.tripPosting.expense.id } : null,
    merchant: transaction.merchant,
    category: transaction.category ? {
      categoryId: transaction.category.id,
      name: transaction.category.name,
      kind: transaction.category.kind,
      archived: transaction.category.archivedAt !== null,
      parentName: transaction.category.parent?.name ?? null,
    } : null,
    paymentMethod: transaction.paymentMethod,
    paymentSource: transaction.paymentSource ? {
      paymentSourceId: transaction.paymentSource.id,
      name: transaction.paymentSource.name,
      archived: transaction.paymentSource.archivedAt !== null,
    } : null,
    note: transaction.note,
    amount: transaction.amount,
    paymentTotal: transaction.paymentTotal,
    refundedTotal,
    refundableAmount: refundableTotal(transaction.kind, transaction.amount, transaction.paymentTotal) - refundedTotal,
    refunds: transaction.refunds.map((refund) => ({ refundId: refund.id, refundDate: refund.refundDate.toISOString().slice(0, 10), amount: refund.amount, selfAmount: refund.selfAmount, allocations: refund.allocations.map((allocation) => ({ debtId: allocation.debtId, counterparty: allocation.debt.counterparty.name, amount: allocation.amount })) })),
    shares: transaction.sourcedDebts.filter((debt) => debt.direction === "advanced").map((debt) => {
      const { settledAmount, refundOffsetAmount } = debtBalance(debt.originalAmount, debt.settlements, debt.allocations);
      return { debtId: debt.id, counterparty: { counterpartyId: debt.counterpartyId, name: debt.counterparty.name, sameNameIndex: sameNameIndexes?.get(debt.counterpartyId) ?? 1 }, amount: debt.originalAmount, settledAmount, refundOffsetAmount, refundAllocatedAmount: debt.allocations.reduce((sum, item) => sum + item.amount, 0), remainingAmount: Math.max(0, debt.originalAmount - settledAmount - refundOffsetAmount) };
    }),
    linkedPeriod: transaction.planPeriods[0] ? {
      planId: transaction.planPeriods[0].planId,
      planName: transaction.planPeriods[0].plan.name,
      planKind: transaction.planPeriods[0].plan.kind,
      sequence: transaction.planPeriods[0].sequence,
      periodMonth: transaction.planPeriods[0].periodMonth.toISOString().slice(0, 7),
    } : null,
    paidByOther: (() => {
      const debt = transaction.sourcedDebts.find((item) => item.direction === "paid_by_other");
      if (!debt) return null;
      const { settledAmount, remainingAmount } = debtBalance(debt.originalAmount, debt.settlements, []);
      return { debtId: debt.id, payer: { counterpartyId: debt.counterpartyId, name: debt.counterparty.name, sameNameIndex: sameNameIndexes?.get(debt.counterpartyId) ?? 1 }, amount: debt.originalAmount, settledAmount, remainingAmount };
    })(),
    channel: transaction.createdVia,
    reconciliationStatus: transaction.statementRows.length > 0 ? "reconciled" as const : "unreconciled" as const,
    version: transaction.version,
  };
}
