import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { lockConfirmedStatementRow } from "@/features/statements/server/statement-imports";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };
const schema = z.object({ categoryId: z.string().uuid(), title: z.string().trim().min(1).max(120).optional() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請提供支出分類");
  const { batchId, rowId } = await params;
  const transaction = await prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, { ledgerId: context.ledger.id, batchId, rowId });
    if (!["pending", "suspected_match"].includes(row.status)) throw new DomainError("ROW_ALREADY_PROCESSED");
    if (!row.transactionDate || row.amount === null || row.nature !== "charge") throw new DomainError("ROW_UNPROCESSABLE");
    // 從信用卡帳單補記的支出，付款方式就是信用卡，不是帳本預設值。
    const source = await tx.paymentSource.findFirst({ where: { id: row.paymentSourceId, ledgerId: context.ledger.id }, select: { sourceType: true } });
    const created = await tx.transaction.create({ data: {
      ledgerId: context.ledger.id, kind: "expense", transactionDate: row.transactionDate,
      title: parsed.data.title ?? row.description, categoryId: parsed.data.categoryId,
      paymentMethod: source?.sourceType === "credit_card" ? "credit_card" : context.ledger.defaultPaymentMethod ?? "cash", paymentSourceId: row.paymentSourceId,
      amount: row.amount, createdVia: "csv",
    } });
    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "backfilled", isEffective: true, transactionId: created.id } });
    return tx.transaction.findFirstOrThrow({ where: { id: created.id, ledgerId: context.ledger.id }, ...transactionView });
  });
  return Response.json({ row: { rowId, status: "backfilled", transactionId: transaction.id }, transaction: toTransactionSummary(transaction) }, { status: 201 });
});
