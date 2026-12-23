import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { writeOnce } from "@/shared/server/idempotent-write";
import { decideStatementRow, detectStatementMapping, makeStatementRows, normalizeStatementAmount, normalizeStatementDate, parseStatementCsv, readStatementImport, statementCandidates, type StatementColumnMapping } from "./statement-imports";

async function lockBatch(tx: Prisma.TransactionClient, ledgerId: string, batchId: string) {
  await tx.$queryRaw`SELECT batch_id FROM statement_imports WHERE batch_id = ${batchId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
}

const hasColumns = (columns: string[], mapping: StatementColumnMapping) =>
  columns.includes(mapping.date) && columns.includes(mapping.amount) && columns.includes(mapping.description);

export async function listStatementImports(ledgerId: string, paymentSourceId?: string) {
  const batches = await prisma.statementImport.findMany({ where: { ledgerId, ...(paymentSourceId ? { paymentSourceId } : {}) }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const items = await Promise.all(batches.map((batch) => readStatementImport(ledgerId, batch.id)));
  return items.filter(Boolean);
}

/** 使用者指定的欄位對應；格式不完整時改用自動辨識。 */
function parseMapping(requested: FormDataEntryValue | null): StatementColumnMapping | null {
  if (typeof requested !== "string") return null;
  let value: Partial<StatementColumnMapping>;
  try {
    value = JSON.parse(requested) as Partial<StatementColumnMapping>;
    if (typeof value.date === "string" && typeof value.amount === "string" && typeof value.description === "string") return { date: value.date, amount: value.amount, description: value.description };
  } catch {
    throw new DomainError("STATEMENT_COLUMNS_MISSING");
  }
  return null;
}

/** 上傳帳單，先建立預覽；確認之前不會對帳。 */
export async function uploadStatement(ledgerId: string, paymentSourceId: string, file: File, requestedMapping: FormDataEntryValue | null) {
  const source = await prisma.paymentSource.findFirst({ where: { id: paymentSourceId, ledgerId, archivedAt: null } });
  if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
  let rawContent: string;
  let columns: string[];
  let sourceRows: string[][];
  try {
    rawContent = await file.text();
    ({ columns, rows: sourceRows } = parseStatementCsv(rawContent));
  } catch {
    throw new DomainError("FILE_UNREADABLE");
  }
  const mapping = parseMapping(requestedMapping) ?? detectStatementMapping(columns);
  if (!mapping || !hasColumns(columns, mapping)) throw new DomainError("STATEMENT_COLUMNS_MISSING");
  if (!sourceRows.length) throw new DomainError("FILE_UNREADABLE", undefined, "帳單檔案沒有資料列");
  const batchId = crypto.randomUUID();
  const normalized = await makeStatementRows({ ledgerId, paymentSourceId, batchId, columns, sourceRows, mapping });
  await prisma.$transaction(async (tx) => {
    await tx.statementImport.create({ data: {
      id: batchId, ledgerId, paymentSourceId, fileName: file.name || "statement.csv",
      fileFingerprint: createHash("sha256").update(rawContent).digest("hex"), rawContent,
      detectedColumns: columns, columnMapping: mapping, status: "previewing", rowCount: normalized.rows.length,
      dateFrom: normalized.dateFrom, dateTo: normalized.dateTo,
    } });
    await tx.statementImportRow.createMany({ data: normalized.rows });
  });
  return readStatementImport(ledgerId, batchId);
}

/** 預覽時改欄位對應，所有列重新解讀。 */
export async function changeColumnMapping(ledgerId: string, batchId: string, version: number, mapping: StatementColumnMapping) {
  await prisma.$transaction(async (tx) => {
    await lockBatch(tx, ledgerId, batchId);
    const batch = await tx.statementImport.findFirst({ where: { id: batchId, ledgerId }, include: { rows: { orderBy: { rowNumber: "asc" } } } });
    if (!batch) throw new DomainError("IMPORT_BATCH_NOT_FOUND");
    if (batch.version !== version) throw new DomainError("VERSION_CONFLICT");
    if (batch.status === "confirmed") throw new DomainError("BATCH_ALREADY_CONFIRMED");
    const parsedCsv = parseStatementCsv(batch.rawContent);
    if (!hasColumns(parsedCsv.columns, mapping)) throw new DomainError("STATEMENT_COLUMNS_MISSING");
    const normalized = await makeStatementRows({ ledgerId, paymentSourceId: batch.paymentSourceId, batchId, columns: parsedCsv.columns, sourceRows: parsedCsv.rows, mapping });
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
  return readStatementImport(ledgerId, batchId);
}

/** 取消預覽時連同上傳的帳單內容一起刪除。已確認的帳單是對帳紀錄，不能刪。 */
export async function cancelStatement(ledgerId: string, batchId: string) {
  await prisma.$transaction(async (tx) => {
    await lockBatch(tx, ledgerId, batchId);
    const batch = await tx.statementImport.findFirst({ where: { id: batchId, ledgerId } });
    if (!batch) throw new DomainError("IMPORT_BATCH_NOT_FOUND");
    if (batch.status === "confirmed") throw new DomainError("BATCH_ALREADY_CONFIRMED");
    await tx.statementImportRow.deleteMany({ where: { ledgerId, batchId } });
    await tx.statementImport.delete({ where: { id: batchId } });
  });
}

/** 確認帳單，開始逐列對帳。 */
export async function confirmStatement(ledgerId: string, batchId: string, eventKey?: string) {
  return writeOnce(ledgerId, eventKey, "POST /statement-imports/confirm", { batchId }, async (tx) => {
    await lockBatch(tx, ledgerId, batchId);
    const batch = await tx.statementImport.findFirst({ where: { id: batchId, ledgerId }, include: { rows: { orderBy: { rowNumber: "asc" } } } });
    if (!batch) throw new DomainError("IMPORT_BATCH_NOT_FOUND");
    if (batch.status === "confirmed") throw new DomainError("BATCH_ALREADY_CONFIRMED");
    await tx.statementImport.update({ where: { id: batchId }, data: { status: "confirmed", confirmedAt: new Date(), version: { increment: 1 } } });
    // 上傳時另一份預覽可能還沒確認，所以確認當下要再比對一次，同一筆才不會被處理兩次。
    const prior = await tx.statementImportRow.findMany({
      where: { ledgerId, paymentSourceId: batch.paymentSourceId, rowKey: { in: batch.rows.map((row) => row.rowKey) }, batchId: { not: batchId }, batch: { status: "confirmed" }, status: { not: "duplicate" } },
      select: { id: true, rowKey: true },
    });
    const priorByKey = new Map(prior.map((row) => [row.rowKey, row.id]));
    for (const row of batch.rows) {
      if (row.status === "duplicate") continue;
      const duplicateOfRowId = priorByKey.get(row.rowKey);
      if (duplicateOfRowId) {
        await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "duplicate", reason: "已處理過", duplicateOfRowId } });
        continue;
      }
      const hasCandidate = Boolean(row.transactionDate && row.amount !== null && row.description && row.nature === "charge"
        && (await statementCandidates(ledgerId, batch.paymentSourceId, row.amount, tx)).length > 0);
      const decision = decideStatementRow({ ...row, hasCandidate });
      if (decision.status !== "pending") await tx.statementImportRow.update({ where: { id: row.id }, data: decision });
    }
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    const result = await readStatementImport(ledgerId, batchId, tx);
    return { body: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue, targetType: "statement_import", targetId: batchId };
  }, 200);
}

/** 重新解讀先前無法處理的列。 */
export async function retryStatement(ledgerId: string, batchId: string) {
  const batch = await prisma.statementImport.findFirst({ where: { id: batchId, ledgerId }, include: { rows: { where: { status: "unprocessable" }, orderBy: { rowNumber: "asc" } } } });
  if (!batch) throw new DomainError("IMPORT_BATCH_NOT_FOUND");
  if (batch.status !== "confirmed") throw new DomainError("BATCH_NOT_CONFIRMED");
  const mapping = batch.columnMapping as StatementColumnMapping;
  for (const row of batch.rows) {
    const raw = row.rawCells as Record<string, string>;
    const transactionDate = normalizeStatementDate(raw[mapping.date]);
    const { amount, nature } = normalizeStatementAmount(raw[mapping.amount]);
    const description = String(raw[mapping.description] ?? "").trim();
    const hasCandidate = Boolean(transactionDate && amount !== null && description && nature === "charge"
      && (await statementCandidates(ledgerId, batch.paymentSourceId, amount)).length > 0);
    const decision = decideStatementRow({ transactionDate, amount, nature, description, hasCandidate });
    await prisma.statementImportRow.update({ where: { id: row.id }, data: { transactionDate, amount, nature, description, ...decision } });
  }
  return readStatementImport(ledgerId, batchId);
}
