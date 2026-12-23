import { createHash } from "node:crypto";
import { parse } from "csv-parse/sync";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";

export type StatementColumnMapping = { date: string; amount: string; description: string };
export async function lockConfirmedStatementRow(
  tx: Prisma.TransactionClient,
  input: { ledgerId: string; batchId: string; rowId: string },
) {
  await tx.$queryRaw`SELECT row_id FROM statement_import_rows WHERE row_id = ${input.rowId}::uuid AND batch_id = ${input.batchId}::uuid AND ledger_id = ${input.ledgerId}::uuid FOR UPDATE`;
  const row = await tx.statementImportRow.findFirst({
    where: { id: input.rowId, batchId: input.batchId, ledgerId: input.ledgerId },
    include: { batch: { select: { status: true } } },
  });
  if (!row) throw new DomainError("IMPORT_ROW_NOT_FOUND");
  if (row.batch.status !== "confirmed") throw new DomainError("BATCH_NOT_CONFIRMED");
  return row;
}

export type StatementRowDecision = "pending" | "suspected_match" | "refund_pending" | "unprocessable";
export function decideStatementRow(input: {
  transactionDate: Date | null;
  amount: number | null;
  description: string;
  nature: "charge" | "refund" | null;
  hasCandidate: boolean;
}): { status: StatementRowDecision; reason: string | null } {
  if (!input.transactionDate) return { status: "unprocessable", reason: "日期不存在" };
  if (input.amount === null) return { status: "unprocessable", reason: "金額含小數" };
  if (!input.description) return { status: "unprocessable", reason: "摘要不可為空" };
  if (input.nature === "refund") return { status: "refund_pending", reason: null };
  return { status: input.hasCandidate ? "suspected_match" : "pending", reason: null };
}
const include = {
  paymentSource: { select: { id: true, name: true, archivedAt: true } },
  rows: { orderBy: { rowNumber: "asc" as const }, include: { duplicateOf: { select: { id: true, batchId: true, status: true } } } },
} satisfies Prisma.StatementImportInclude;

export function parseStatementCsv(content: string) {
  const records = parse(content, { bom: true, delimiter: [",", ";"], skip_empty_lines: true, relax_column_count: true, trim: true }) as string[][];
  const [columns = [], ...rows] = records;
  return { columns: columns.map((column) => String(column).trim()), rows };
}

export function detectStatementMapping(columns: string[]): StatementColumnMapping | null {
  const pick = (aliases: string[]) => columns.find((column) => aliases.includes(column.trim().toLowerCase()));
  const date = pick(["交易日", "交易日期", "日期", "消費日期", "交易時間", "date"]);
  const amount = pick(["消費金額", "交易金額", "金額", "amount"]);
  const description = pick(["商店", "摘要", "交易摘要", "項目", "description", "merchant"]);
  return date && amount && description ? { date, amount, description } : null;
}

export function normalizeStatementDate(value: string | undefined) {
  const text = value?.trim() ?? "";
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return null;
  return date;
}

export function normalizeStatementAmount(value: string | undefined) {
  const text = value?.trim().replace(/[,$\s]/g, "") ?? "";
  if (!text) return { amount: null, nature: null };
  const isRefund = text.startsWith("-") || (text.startsWith("(") && text.endsWith(")"));
  const number = Number(text.replace(/[()]/g, "").replace(/^-/, ""));
  if (!Number.isSafeInteger(number) || number <= 0) return { amount: null, nature: null };
  return { amount: number, nature: isRefund ? "refund" as const : "charge" as const };
}

function statementRowKey(date: Date | null, amount: number | null, description: string, occurrence: number) {
  return createHash("sha256").update(`${date?.toISOString().slice(0, 10) ?? ""}\0${amount ?? ""}\0${description.trim()}\0${occurrence}`).digest("hex");
}

export async function statementCandidates(ledgerId: string, paymentSourceId: string, amount: number, client: Prisma.TransactionClient = prisma) {
  const transactions = await client.transaction.findMany({
    where: {
      ledgerId, paymentSourceId, statementRows: { none: {} },
      OR: [
        { kind: "expense", amount },
        { kind: { in: ["split_payment", "paid_by_other"] }, paymentTotal: amount },
      ],
    },
    include: { category: { include: { parent: { select: { name: true } } } }, paymentSource: true },
    orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }],
  });
  return transactions.map((transaction) => ({
    transactionId: transaction.id, kind: transaction.kind,
    transactionDate: transaction.transactionDate.toISOString().slice(0, 10), title: transaction.title,
    category: transaction.category ? { categoryId: transaction.category.id, name: transaction.category.name, kind: transaction.category.kind, parentName: transaction.category.parent?.name ?? null } : null,
    paymentMethod: transaction.paymentMethod,
    paymentSource: transaction.paymentSource ? { paymentSourceId: transaction.paymentSource.id, name: transaction.paymentSource.name } : null,
    amount: transaction.amount, paymentTotal: transaction.paymentTotal,
  }));
}

export async function readStatementImport(ledgerId: string, batchId: string, client: Prisma.TransactionClient = prisma) {
  const batch = await client.statementImport.findFirst({ where: { id: batchId, ledgerId }, include });
  if (!batch) return null;
  const counts = batch.rows.reduce<Record<string, number>>((result, row) => {
    result[row.status] = (result[row.status] ?? 0) + 1;
    return result;
  }, {});
  return {
    batchId: batch.id,
    paymentSource: { paymentSourceId: batch.paymentSource.id, name: batch.paymentSource.name, archived: batch.paymentSource.archivedAt !== null },
    fileName: batch.fileName,
    status: batch.status,
    rowCount: batch.rowCount,
    dateFrom: batch.dateFrom?.toISOString().slice(0, 10) ?? null,
    dateTo: batch.dateTo?.toISOString().slice(0, 10) ?? null,
    counts,
    createdAt: batch.createdAt.toISOString(),
    confirmedAt: batch.confirmedAt?.toISOString() ?? null,
    version: batch.version,
    detectedColumns: batch.detectedColumns,
    columnMapping: batch.columnMapping,
    rows: await Promise.all(batch.rows.map(async (row) => ({
      rowId: row.id, rowNumber: row.rowNumber, rawCells: row.rawCells,
      transactionDate: row.transactionDate?.toISOString().slice(0, 10) ?? null,
      amount: row.amount === null ? null : row.nature === "refund" ? -row.amount : row.amount,
      nature: row.nature, description: row.description, status: row.status, reason: row.reason,
      previousResult: row.duplicateOf ? { batchId: row.duplicateOf.batchId, rowId: row.duplicateOf.id, status: row.duplicateOf.status } : null,
      transactionId: row.transactionId, refundId: row.refundId,
      candidates: row.status === "suspected_match" && row.amount !== null ? await statementCandidates(batch.ledgerId, batch.paymentSourceId, row.amount, client) : [],
    }))),
  };
}

export async function makeStatementRows(args: {
  ledgerId: string;
  paymentSourceId: string;
  batchId: string;
  columns: string[];
  sourceRows: string[][];
  mapping: StatementColumnMapping;
}) {
  const priorRows = await prisma.statementImportRow.findMany({
    where: { ledgerId: args.ledgerId, paymentSourceId: args.paymentSourceId, batch: { status: "confirmed" }, status: { not: "duplicate" } },
    orderBy: { rowNumber: "asc" },
  });
  const priorByKey = new Map(priorRows.map((row) => [row.rowKey, row]));
  const occurrences = new Map<string, number>();
  const dated: Date[] = [];
  const rows = args.sourceRows.map((cells, index) => {
    const rawCells = Object.fromEntries(args.columns.map((column, cellIndex) => [column, cells[cellIndex] ?? ""]));
    const transactionDate = normalizeStatementDate(rawCells[args.mapping.date]);
    const normalizedAmount = normalizeStatementAmount(rawCells[args.mapping.amount]);
    const description = String(rawCells[args.mapping.description] ?? "").trim();
    if (transactionDate) dated.push(transactionDate);
    const identity = `${transactionDate?.toISOString().slice(0, 10) ?? ""}\0${normalizedAmount.amount ?? ""}\0${description}`;
    const occurrence = (occurrences.get(identity) ?? 0) + 1;
    occurrences.set(identity, occurrence);
    const rowKey = statementRowKey(transactionDate, normalizedAmount.amount, description, occurrence);
    const duplicate = priorByKey.get(rowKey);
    const missingValue = !transactionDate || !normalizedAmount.amount || !description;
    return {
      ledgerId: args.ledgerId, batchId: args.batchId, paymentSourceId: args.paymentSourceId,
      rowNumber: index + 1, rowKey, rawCells, transactionDate, amount: normalizedAmount.amount,
      nature: normalizedAmount.nature, description,
      status: duplicate ? "duplicate" as const : "pending" as const,
      reason: duplicate ? "已處理過" : missingValue ? "資料欄位無法辨識" : null,
      duplicateOfRowId: duplicate?.id ?? null,
    };
  });
  return { rows, dateFrom: dated.length ? new Date(Math.min(...dated.map((date) => date.getTime()))) : null, dateTo: dated.length ? new Date(Math.max(...dated.map((date) => date.getTime()))) : null };
}
