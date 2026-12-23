import { createHash } from "node:crypto";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { detectStatementMapping, makeStatementRows, parseStatementCsv, readStatementImport, type StatementColumnMapping } from "@/features/statements/server/statement-imports";

export const GET = withLedger(async (request, context) => {
  const paymentSourceId = new URL(request.url).searchParams.get("paymentSourceId") ?? undefined;
  const batches = await prisma.statementImport.findMany({ where: { ledgerId: context.ledger.id, ...(paymentSourceId ? { paymentSourceId } : {}) }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const items = await Promise.all(batches.map((batch) => readStatementImport(context.ledger.id, batch.id)));
  return Response.json({ items: items.filter(Boolean) });
});

export const POST = withLedger(async (request, context) => {
  const form = await request.formData().catch(() => null);
  if (!form) return jsonError(422, "FILE_UNREADABLE", "帳單檔案無法讀取");
  const paymentSourceId = form.get("paymentSourceId");
  const file = form.get("file");
  if (typeof paymentSourceId !== "string" || !(file instanceof File)) return jsonError(422, "FILE_UNREADABLE", "帳單檔案無法讀取");
  const source = await prisma.paymentSource.findFirst({ where: { id: paymentSourceId, ledgerId: context.ledger.id, archivedAt: null } });
  if (!source) return jsonError(422, "PAYMENT_SOURCE_UNAVAILABLE", "付款來源不可用");
  let rawContent: string;
  let columns: string[];
  let sourceRows: string[][];
  try {
    rawContent = await file.text();
    ({ columns, rows: sourceRows } = parseStatementCsv(rawContent));
  } catch {
    return jsonError(422, "FILE_UNREADABLE", "帳單檔案無法讀取");
  }
  let mapping: StatementColumnMapping | null = null;
  const requestedMapping = form.get("columnMapping");
  if (typeof requestedMapping === "string") {
    try {
      const value = JSON.parse(requestedMapping) as Partial<StatementColumnMapping>;
      if (typeof value.date === "string" && typeof value.amount === "string" && typeof value.description === "string") mapping = { date: value.date, amount: value.amount, description: value.description };
    } catch {
      return jsonError(422, "STATEMENT_COLUMNS_MISSING", "缺少必要欄位");
    }
  }
  mapping ??= detectStatementMapping(columns);
  if (!mapping || !columns.includes(mapping.date) || !columns.includes(mapping.amount) || !columns.includes(mapping.description)) {
    return jsonError(422, "STATEMENT_COLUMNS_MISSING", "缺少必要欄位");
  }
  if (!sourceRows.length) return jsonError(422, "FILE_UNREADABLE", "帳單檔案沒有資料列");
  const batchId = crypto.randomUUID();
  const normalized = await makeStatementRows({ ledgerId: context.ledger.id, paymentSourceId, batchId, columns, sourceRows, mapping });
  const created = await prisma.$transaction(async (tx) => {
    const batch = await tx.statementImport.create({ data: {
      id: batchId, ledgerId: context.ledger.id, paymentSourceId, fileName: file.name || "statement.csv",
      fileFingerprint: createHash("sha256").update(rawContent).digest("hex"), rawContent,
      detectedColumns: columns, columnMapping: mapping, status: "previewing", rowCount: normalized.rows.length,
      dateFrom: normalized.dateFrom, dateTo: normalized.dateTo,
    } });
    await tx.statementImportRow.createMany({ data: normalized.rows });
    return batch;
  });
  const result = await readStatementImport(context.ledger.id, created.id);
  return Response.json(result, { status: 201 });
});
