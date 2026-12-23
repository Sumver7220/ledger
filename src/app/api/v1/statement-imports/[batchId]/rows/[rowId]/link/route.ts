import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { lockConfirmedStatementRow } from "@/features/statements/server/statement-imports";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };
const schema = z.object({ transactionId: z.string().uuid() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請提供有效的交易識別");
  const { batchId, rowId } = await params;

  const result = await prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, { ledgerId: context.ledger.id, batchId, rowId });
    if (!["pending", "suspected_match"].includes(row.status)) throw new DomainError("ROW_ALREADY_PROCESSED");
    if (row.nature !== "charge") throw new DomainError("ROW_NOT_CHARGE");

    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${parsed.data.transactionId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: parsed.data.transactionId, ledgerId: context.ledger.id } });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    if (transaction.paymentSourceId !== row.paymentSourceId) throw new DomainError("PAYMENT_SOURCE_MISMATCH");
    const matchesAmount = transaction.kind === "expense"
      ? transaction.amount === row.amount
      : transaction.kind === "split_payment" && transaction.paymentTotal === row.amount;
    if (!matchesAmount) throw new DomainError("AMOUNT_MISMATCH");
    if (await tx.statementImportRow.findFirst({ where: { transactionId: transaction.id, ledgerId: context.ledger.id } })) {
      throw new DomainError("TRANSACTION_ALREADY_RECONCILED");
    }

    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "linked", isEffective: true, transactionId: transaction.id } });
    const updated = await tx.transaction.update({ where: { id: transaction.id }, data: { version: { increment: 1 } } });
    return { rowId: row.id, status: "linked", transactionId: transaction.id, transactionVersion: updated.version };
  });
  return Response.json({ row: { rowId: result.rowId, status: result.status, transactionId: result.transactionId }, transaction: { transactionId: result.transactionId, reconciliationStatus: "reconciled", version: result.transactionVersion } });
});
