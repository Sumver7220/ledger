import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { decideStatementRow, normalizeStatementAmount, normalizeStatementDate, readStatementImport, statementCandidates, type StatementColumnMapping } from "@/features/statements/server/statement-imports";

type RouteContext = { params: Promise<{ batchId: string }> };
export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  const batch = await prisma.statementImport.findFirst({ where: { id: batchId, ledgerId: context.ledger.id }, include: { rows: { where: { status: "unprocessable" }, orderBy: { rowNumber: "asc" } } } });
  if (!batch) return jsonError(404, "IMPORT_BATCH_NOT_FOUND", "批次不存在");
  if (batch.status !== "confirmed") return jsonError(409, "BATCH_NOT_CONFIRMED", "批次尚未確認");
  const mapping = batch.columnMapping as StatementColumnMapping;
  for (const row of batch.rows) {
    const raw = row.rawCells as Record<string, string>;
    const transactionDate = normalizeStatementDate(raw[mapping.date]);
    const { amount, nature } = normalizeStatementAmount(raw[mapping.amount]);
    const description = String(raw[mapping.description] ?? "").trim();
    const hasCandidate = Boolean(transactionDate && amount !== null && description && nature === "charge"
      && (await statementCandidates(context.ledger.id, batch.paymentSourceId, amount)).length > 0);
    const decision = decideStatementRow({ transactionDate, amount, nature, description, hasCandidate });
    await prisma.statementImportRow.update({ where: { id: row.id }, data: { transactionDate, amount, nature, description, ...decision } });
  }
  const result = await readStatementImport(context.ledger.id, batchId);
  return Response.json(result);
});
