import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { remainingRefundable, refundableTotal } from "@/features/transactions/domain/refund-balance";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { lockConfirmedStatementRow } from "@/features/statements/server/statement-imports";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };
const schema = z.object({ transactionId: z.string().uuid() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請提供有效的原消費識別");
  const { batchId, rowId } = await params;

  const result = await prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, { ledgerId: context.ledger.id, batchId, rowId });
    if (row.status !== "refund_pending" || row.nature !== "refund" || !row.transactionDate) throw new DomainError("ROW_NOT_REFUND_PENDING");

    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${parsed.data.transactionId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: parsed.data.transactionId, ledgerId: context.ledger.id }, ...transactionView });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    if (transaction.kind !== "expense") throw new DomainError("REFUND_TARGET_UNSUPPORTED");
    const refundable = remainingRefundable(refundableTotal(transaction.kind, transaction.amount, transaction.paymentTotal), transaction.refunds);
    if (row.amount === null || row.amount > refundable) throw new DomainError("EXCEEDS_REFUNDABLE");

    const refund = await tx.refund.create({ data: {
      ledgerId: context.ledger.id, transactionId: transaction.id,
      refundDate: row.transactionDate, amount: row.amount, selfAmount: row.amount, createdVia: "csv",
    } });
    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "refund_resolved", refundId: refund.id } });
    await tx.transaction.update({ where: { id: transaction.id }, data: { version: { increment: 1 } } });
    const updated = await tx.transaction.findFirstOrThrow({ where: { id: transaction.id, ledgerId: context.ledger.id }, ...transactionView });
    return { refund, transaction: updated };
  });
  return Response.json({ row: { rowId, status: "refund_resolved", refundId: result.refund.id }, refund: { refundId: result.refund.id, refundDate: result.refund.refundDate.toISOString().slice(0, 10), amount: result.refund.amount }, transaction: toTransactionSummary(result.transaction) });
});
