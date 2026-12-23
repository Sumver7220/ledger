import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { makeStatementRows, parseStatementCsv, readStatementImport, type StatementColumnMapping } from "@/features/statements/server/statement-imports";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ batchId: string }> };
const schema = z.object({ date: z.string().min(1), amount: z.string().min(1), description: z.string().min(1) });

export const PUT = withLedger(async (request, context, { params }: RouteContext) => {
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "STATEMENT_COLUMNS_MISSING", "缺少必要欄位");
  const mapping = parsed.data as StatementColumnMapping;
  const { batchId } = await params;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT batch_id FROM statement_imports WHERE batch_id = ${batchId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const batch = await tx.statementImport.findFirst({ where: { id: batchId, ledgerId: context.ledger.id }, include: { rows: { orderBy: { rowNumber: "asc" } } } });
    if (!batch) throw new DomainError("IMPORT_BATCH_NOT_FOUND");
    if (batch.version !== version) throw new DomainError("VERSION_CONFLICT");
    if (batch.status === "confirmed") throw new DomainError("BATCH_ALREADY_CONFIRMED");
    const parsedCsv = parseStatementCsv(batch.rawContent);
    if (!parsedCsv.columns.includes(mapping.date) || !parsedCsv.columns.includes(mapping.amount) || !parsedCsv.columns.includes(mapping.description)) throw new DomainError("STATEMENT_COLUMNS_MISSING");
    const normalized = await makeStatementRows({ ledgerId: context.ledger.id, paymentSourceId: batch.paymentSourceId, batchId, columns: parsedCsv.columns, sourceRows: parsedCsv.rows, mapping });
    await tx.statementImport.update({ where: { id: batchId }, data: { columnMapping: mapping, dateFrom: normalized.dateFrom, dateTo: normalized.dateTo, version: { increment: 1 } } });
    for (const row of normalized.rows) {
      const existing = batch.rows[row.rowNumber - 1];
      if (!existing) throw new Error("STATEMENT_ROWS_INVALID");
      await tx.statementImportRow.update({ where: { id: existing.id }, data: {
        rowKey: row.rowKey, rawCells: row.rawCells, transactionDate: row.transactionDate, amount: row.amount,
        nature: row.nature, description: row.description, status: row.status, reason: row.reason,
        duplicateOfRowId: row.duplicateOfRowId,
      } });
    }
  });
  const result = await readStatementImport(context.ledger.id, batchId);
  return Response.json(result);
});
