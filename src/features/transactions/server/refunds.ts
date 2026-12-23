import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { writeOnce } from "@/shared/server/idempotent-write";
import { ledgerSameNameIndexes } from "@/features/debts/server/same-name-indexes";
import { planRefundAllocations } from "@/features/transactions/domain/refund-allocation-plan";
import { refundableTotal, remainingRefundable } from "@/features/transactions/domain/refund-balance";
import { deleteRefund, removeAllocationDebts } from "./refund-removal";
import { toTransactionSummary, transactionView } from "./transaction-view";

export type RefundInput = { refundDate: string; amount: number; selfAmount?: number; allocations?: Array<{ debtId: string; amount: number }> };
type AllocationPlan = ReturnType<typeof planRefundAllocations>;

const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);
const total = (items: Array<{ amount: number }>) => items.reduce((sum, item) => sum + item.amount, 0);

/** 鎖住原交易再讀，避免同時退款超過可退金額。 */
async function lockTransaction(tx: Prisma.TransactionClient, ledgerId: string, transactionId: string) {
  await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
  const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId }, ...transactionView });
  if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
  return transaction;
}

/** 寫入分給各對象的退款；超過對方尚欠的部分，另外記成應退還給對方的往來。 */
async function writeAllocations(tx: Prisma.TransactionClient, ledgerId: string, refund: { id: string; refundDate: string; title: string }, plans: AllocationPlan) {
  const createdPayableDebts = [];
  for (const plan of plans) {
    let overpaidDebtId: string | null = null;
    if (plan.overpaidAmount > 0) {
      const payable = await tx.debt.create({ data: {
        ledgerId, counterpartyId: plan.debt.counterpartyId, direction: "refund_payable",
        originalAmount: plan.overpaidAmount, occurredOn: dateOnly(refund.refundDate),
        description: `退款返還：${refund.title}`, sourceRefundId: refund.id, createdVia: "web",
      } });
      overpaidDebtId = payable.id;
      createdPayableDebts.push({ debtId: payable.id, counterpartyId: plan.debt.counterpartyId, counterpartyName: plan.debt.counterparty.name, originalAmount: payable.originalAmount, remainingAmount: payable.originalAmount, direction: payable.direction });
    }
    await tx.refundAllocation.create({ data: { ledgerId, refundId: refund.id, debtId: plan.debt.id, amount: plan.amount, offsetAmount: plan.offsetAmount, overpaidDebtId } });
  }
  return createdPayableDebts;
}

export async function recordRefund(ledgerId: string, transactionId: string, input: RefundInput, eventKey?: string) {
  return writeOnce(ledgerId, eventKey, "POST /refunds", { transactionId, ...input }, async (tx) => {
    const transaction = await lockTransaction(tx, ledgerId, transactionId);
    if (transaction.kind === "paid_by_other") throw new DomainError("REFUND_NOT_SUPPORTED_FOR_PAID_BY_OTHER");
    if (transaction.kind !== "expense" && transaction.kind !== "split_payment") throw new DomainError("REFUND_ONLY_FOR_EXPENSE");
    const refundableRemaining = remainingRefundable(
      refundableTotal(transaction.kind, transaction.amount, transaction.paymentTotal),
      transaction.refunds,
    );
    if (input.amount > refundableRemaining) throw new DomainError("EXCEEDS_REFUNDABLE", { refundableRemaining });

    const selfAmount = input.selfAmount ?? input.amount;
    const allocations = input.allocations ?? [];
    if (transaction.kind === "expense") {
      if (selfAmount !== input.amount || allocations.length) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
    } else {
      if (selfAmount + total(allocations) !== input.amount) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
      if (selfAmount + transaction.refunds.reduce((sum, refund) => sum + refund.selfAmount, 0) > transaction.amount) throw new DomainError("REFUND_ALLOCATION_EXCEEDS_SHARE");
    }
    const plans = transaction.kind === "split_payment" ? planRefundAllocations(transaction.sourcedDebts, allocations) : [];

    const refund = await tx.refund.create({ data: { ledgerId, transactionId, refundDate: dateOnly(input.refundDate), amount: input.amount, selfAmount, createdVia: "web" } });
    const createdPayableDebts = await writeAllocations(tx, ledgerId, { id: refund.id, refundDate: input.refundDate, title: transaction.title }, plans);
    await tx.transaction.update({ where: { id: transactionId }, data: { version: { increment: 1 } } });
    const updated = await tx.transaction.findFirstOrThrow({ where: { id: transactionId, ledgerId }, ...transactionView });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    const body = {
      refund: { refundId: refund.id, refundDate: refund.refundDate.toISOString().slice(0, 10), amount: refund.amount, selfAmount: refund.selfAmount, allocations: plans.map(({ debt, amount }) => ({ debtId: debt.id, counterparty: debt.counterparty.name, amount })) },
      transaction: toTransactionSummary(updated, await ledgerSameNameIndexes(ledgerId, tx)),
      createdPayableDebts,
    };
    return { body: JSON.parse(JSON.stringify(body)) as Prisma.InputJsonValue, targetType: "refund", targetId: refund.id };
  });
}

export async function editRefund(ledgerId: string, transactionId: string, refundId: string, version: number, input: RefundInput) {
  return prisma.$transaction(async (tx) => {
    const transaction = await lockTransaction(tx, ledgerId, transactionId);
    if (!transaction.refunds.some((item) => item.id === refundId)) throw new DomainError("REFUND_NOT_FOUND");
    if (transaction.version !== version) throw new DomainError("VERSION_CONFLICT");
    const split = transaction.kind === "split_payment";
    if (!split && transaction.kind !== "expense") throw new DomainError("REFUND_ONLY_FOR_EXPENSE");
    const refundableRemaining = remainingRefundable(
      refundableTotal(transaction.kind, transaction.amount, transaction.paymentTotal),
      transaction.refunds,
      refundId,
    );
    if (input.amount > refundableRemaining) throw new DomainError("EXCEEDS_REFUNDABLE", { refundableRemaining });
    const selfAmount = split ? input.selfAmount : input.amount;
    const allocations = split ? input.allocations ?? [] : [];
    if (selfAmount === undefined || (split && selfAmount + total(allocations) !== input.amount)) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
    if (!split && input.selfAmount !== undefined && input.selfAmount !== input.amount) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
    if (split && selfAmount + transaction.refunds.reduce((sum, refund) => sum + (refund.id === refundId ? 0 : refund.selfAmount), 0) > transaction.amount) throw new DomainError("REFUND_ALLOCATION_EXCEEDS_SHARE");
    const plans = split ? planRefundAllocations(transaction.sourcedDebts, allocations, refundId) : [];

    await removeAllocationDebts(tx, refundId);
    await tx.refund.update({ where: { id: refundId }, data: { refundDate: dateOnly(input.refundDate), amount: input.amount, selfAmount } });
    const createdPayableDebts = await writeAllocations(tx, ledgerId, { id: refundId, refundDate: input.refundDate, title: transaction.title }, plans);
    await tx.transaction.update({ where: { id: transactionId }, data: { version: { increment: 1 } } });
    const updated = await tx.transaction.findFirstOrThrow({ where: { id: transactionId, ledgerId }, ...transactionView });
    const refund = updated.refunds.find((item) => item.id === refundId)!;
    return {
      refund: { refundId, refundDate: refund.refundDate.toISOString().slice(0, 10), amount: refund.amount, selfAmount: refund.selfAmount, allocations: refund.allocations.map((allocation) => ({ debtId: allocation.debtId, counterparty: allocation.debt.counterparty.name, amount: allocation.amount })) },
      transaction: toTransactionSummary(updated, await ledgerSameNameIndexes(ledgerId, tx)),
      createdPayableDebts,
    };
  });
}

/** 刪除一筆退款，回傳更新後的原交易。 */
export async function removeRefund(ledgerId: string, transactionId: string, refundId: string, version: number) {
  const updated = await prisma.$transaction(async (tx) => {
    const transaction = await lockTransaction(tx, ledgerId, transactionId);
    if (!transaction.refunds.some((item) => item.id === refundId)) throw new DomainError("REFUND_NOT_FOUND");
    if (transaction.version !== version) throw new DomainError("VERSION_CONFLICT");
    await deleteRefund(tx, { ledgerId, transactionId, refundId });
    return tx.transaction.findFirstOrThrow({ where: { id: transactionId, ledgerId }, ...transactionView });
  });
  return toTransactionSummary(updated, await ledgerSameNameIndexes(ledgerId));
}
