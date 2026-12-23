import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountOrZeroSchema, amountSchema } from "@/shared/server/http/schemas";
import { prisma } from "@/shared/server/db/prisma";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { ledgerSameNameIndexes } from "@/features/debts/server/same-name-indexes";
import { refundableTotal, remainingRefundable } from "@/features/transactions/domain/refund-balance";
import { planRefundAllocations } from "@/features/transactions/domain/refund-allocation-plan";
import { DomainError } from "@/shared/domain/errors";
import { deleteRefund, removeAllocationDebts } from "@/features/transactions/server/refund-removal";

type RouteContext = { params: Promise<{ transactionId: string; refundId: string }> };
const schema = z.object({ refundDate: z.iso.date(), amount: amountSchema, selfAmount: amountOrZeroSchema.optional(), allocations: z.array(z.object({ debtId: z.string().uuid(), amount: amountSchema })).optional() });
async function readVersion(request: Request) { const version = Number(request.headers.get("if-match")?.replaceAll('"', "")); return Number.isInteger(version) ? version : null; }


export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const version = await readVersion(request);
  if (version === null) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "請輸入有效退款日期與金額");
  const { transactionId, refundId } = await params;
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId: context.ledger.id }, ...transactionView });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    const current = transaction.refunds.find((item) => item.id === refundId);
    if (!current) throw new DomainError("REFUND_NOT_FOUND");
    if (transaction.version !== version) throw new DomainError("VERSION_CONFLICT");
    const split = transaction.kind === "split_payment";
    if (!split && transaction.kind !== "expense") throw new DomainError("REFUND_ONLY_FOR_EXPENSE");
    const refundLimit = remainingRefundable(
      refundableTotal(transaction.kind, transaction.amount, transaction.paymentTotal),
      transaction.refunds,
      refundId,
    );
    if (parsed.data.amount > refundLimit) throw new DomainError("EXCEEDS_REFUNDABLE", { refundableRemaining: refundLimit });
    const selfAmount = split ? parsed.data.selfAmount : parsed.data.amount;
    const allocations = split ? parsed.data.allocations ?? [] : [];
    if (selfAmount === undefined || (split && selfAmount + allocations.reduce((sum, item) => sum + item.amount, 0) !== parsed.data.amount)) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
    if (!split && parsed.data.selfAmount !== undefined && parsed.data.selfAmount !== parsed.data.amount) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
    if (split && selfAmount + transaction.refunds.reduce((sum, refund) => sum + (refund.id === refundId ? 0 : refund.selfAmount), 0) > transaction.amount) throw new DomainError("REFUND_ALLOCATION_EXCEEDS_SHARE");
    const plans = split ? planRefundAllocations(transaction.sourcedDebts, allocations, refundId) : [];

    await removeAllocationDebts(tx, refundId);
    await tx.refund.update({ where: { id: refundId }, data: { refundDate: new Date(`${parsed.data.refundDate}T00:00:00.000Z`), amount: parsed.data.amount, selfAmount } });
    const createdPayableDebts = [];
    for (const item of plans) {
      let overpaidDebtId: string | null = null;
      if (item.overpaidAmount > 0) {
        const payable = await tx.debt.create({ data: { ledgerId: context.ledger.id, counterpartyId: item.debt.counterpartyId, direction: "refund_payable", originalAmount: item.overpaidAmount, occurredOn: new Date(`${parsed.data.refundDate}T00:00:00.000Z`), description: `退款返還：${transaction.title}`, sourceRefundId: refundId, createdVia: "web" } });
        overpaidDebtId = payable.id;
        createdPayableDebts.push({ debtId: payable.id, counterpartyId: item.debt.counterpartyId, counterpartyName: item.debt.counterparty.name, originalAmount: payable.originalAmount, remainingAmount: payable.originalAmount, direction: payable.direction });
      }
      await tx.refundAllocation.create({ data: { ledgerId: context.ledger.id, refundId, debtId: item.debt.id, amount: item.amount, offsetAmount: item.offsetAmount, overpaidDebtId } });
    }
    await tx.transaction.update({ where: { id: transactionId }, data: { version: { increment: 1 } } });
    const updated = await tx.transaction.findFirstOrThrow({ where: { id: transactionId, ledgerId: context.ledger.id }, ...transactionView });
    const updatedRefund = updated.refunds.find((item) => item.id === refundId)!;
    return { refund: { refundId, refundDate: updatedRefund.refundDate.toISOString().slice(0, 10), amount: updatedRefund.amount, selfAmount: updatedRefund.selfAmount, allocations: updatedRefund.allocations.map((allocation) => ({ debtId: allocation.debtId, counterparty: allocation.debt.counterparty.name, amount: allocation.amount })) }, transaction: toTransactionSummary(updated, await ledgerSameNameIndexes(context.ledger.id, tx)), createdPayableDebts };
  });
  return Response.json(result);
});

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const version = await readVersion(request);
  if (version === null) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const { transactionId, refundId } = await params;
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId: context.ledger.id }, ...transactionView });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    if (!transaction.refunds.some((item) => item.id === refundId)) throw new DomainError("REFUND_NOT_FOUND");
    if (transaction.version !== version) throw new DomainError("VERSION_CONFLICT");
    await deleteRefund(tx, { ledgerId: context.ledger.id, transactionId, refundId });
    return await tx.transaction.findFirstOrThrow({ where: { id: transactionId, ledgerId: context.ledger.id }, ...transactionView });
  });
  return Response.json(toTransactionSummary(updated, await ledgerSameNameIndexes(context.ledger.id)));
});
