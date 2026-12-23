import { z } from "zod";
import { assertNotTripManaged } from "@/features/trips/server/service";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountOrZeroSchema, amountSchema } from "@/shared/server/http/schemas";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { ledgerSameNameIndexes } from "@/features/debts/server/same-name-indexes";
import { refundableTotal, remainingRefundable } from "@/features/transactions/domain/refund-balance";
import { planRefundAllocations } from "@/features/transactions/domain/refund-allocation-plan";
import { DomainError } from "@/shared/domain/errors";
import { idempotentResponse, writeOnce } from "@/shared/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";

type RouteContext = { params: Promise<{ transactionId: string }> };
const schema = z.object({
  refundDate: z.iso.date(), amount: amountSchema,
  selfAmount: amountOrZeroSchema.optional(),
  allocations: z.array(z.object({ debtId: z.string().uuid(), amount: amountSchema })).optional(),
});

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return jsonError(422, "AMOUNT_INVALID", "請輸入有效退款日期與金額");
  const { transactionId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, transactionId });
  const eventKey = request.headers.get("idempotency-key") ?? undefined;
  const result = await writeOnce(context.ledger.id, eventKey, "POST /refunds", { transactionId, ...input.data }, async (tx) => {
    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId: context.ledger.id }, ...transactionView });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    if (transaction.kind === "paid_by_other") throw new DomainError("REFUND_NOT_SUPPORTED_FOR_PAID_BY_OTHER");
    if (transaction.kind !== "expense" && transaction.kind !== "split_payment") throw new DomainError("REFUND_ONLY_FOR_EXPENSE");
    const refundableRemaining = remainingRefundable(
      refundableTotal(transaction.kind, transaction.amount, transaction.paymentTotal),
      transaction.refunds,
    );
    if (input.data.amount > refundableRemaining) throw new DomainError("EXCEEDS_REFUNDABLE", { refundableRemaining: refundableRemaining });

    const selfAmount = input.data.selfAmount ?? input.data.amount;
    const allocations = input.data.allocations ?? [];
    if (transaction.kind === "expense") {
      if (selfAmount !== input.data.amount || allocations.length) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
    } else {
      if (selfAmount + allocations.reduce((sum, allocation) => sum + allocation.amount, 0) !== input.data.amount) throw new DomainError("REFUND_ALLOCATION_MISMATCH");
      if (selfAmount + transaction.refunds.reduce((sum, refund) => sum + refund.selfAmount, 0) > transaction.amount) throw new DomainError("REFUND_ALLOCATION_EXCEEDS_SHARE");
    }
    const allocationPlan = transaction.kind === "split_payment"
      ? planRefundAllocations(transaction.sourcedDebts, allocations)
      : [];

    const refund = await tx.refund.create({ data: { ledgerId: context.ledger.id, transactionId, refundDate: new Date(`${input.data.refundDate}T00:00:00.000Z`), amount: input.data.amount, selfAmount, createdVia: "web" } });
    const createdPayableDebts = [];
    for (const allocation of allocationPlan) {
      let overpaidDebtId: string | null = null;
      if (allocation.overpaidAmount > 0) {
        const payable = await tx.debt.create({ data: {
          ledgerId: context.ledger.id, counterpartyId: allocation.debt.counterpartyId, direction: "refund_payable",
          originalAmount: allocation.overpaidAmount, occurredOn: new Date(`${input.data.refundDate}T00:00:00.000Z`),
          description: `退款返還：${transaction.title}`, sourceRefundId: refund.id, createdVia: "web",
        } });
        overpaidDebtId = payable.id;
        createdPayableDebts.push({ debtId: payable.id, counterpartyId: allocation.debt.counterpartyId, counterpartyName: allocation.debt.counterparty.name, originalAmount: payable.originalAmount, remainingAmount: payable.originalAmount, direction: payable.direction });
      }
      await tx.refundAllocation.create({ data: { ledgerId: context.ledger.id, refundId: refund.id, debtId: allocation.debt.id, amount: allocation.amount, offsetAmount: allocation.offsetAmount, overpaidDebtId } });
    }
    await tx.transaction.update({ where: { id: transactionId }, data: { version: { increment: 1 } } });
    const updated = await tx.transaction.findFirstOrThrow({ where: { id: transactionId, ledgerId: context.ledger.id }, ...transactionView });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    return { body: JSON.parse(JSON.stringify({ refund: { refundId: refund.id, refundDate: refund.refundDate.toISOString().slice(0, 10), amount: refund.amount, selfAmount: refund.selfAmount, allocations: allocationPlan.map(({ debt, amount }) => ({ debtId: debt.id, counterparty: debt.counterparty.name, amount })) }, transaction: toTransactionSummary(updated, await ledgerSameNameIndexes(context.ledger.id, tx)), createdPayableDebts })) as Prisma.InputJsonValue, targetType: "refund", targetId: refund.id };
  });
  return idempotentResponse(result);
});
