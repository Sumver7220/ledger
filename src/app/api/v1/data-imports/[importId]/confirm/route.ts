import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { dataImportResponse } from "@/features/data-transfer/server/data-imports";
import { BACKUP_ARRAY_BY_TABLE, BACKUP_DELETE_ORDER, BACKUP_INSERT_ORDER } from "@/features/data-transfer/server/backup-data";
import { importPrototype } from "@/features/data-transfer/server/prototype-imports";
import { idempotentResponse, writeOnce } from "@/shared/server/idempotent-write";
import { importDifferences } from "@/features/data-transfer/domain/import-diff";
import type { Prisma } from "@/generated/prisma/client";
import { orderedPaymentMethods } from "@/shared/domain/display-order";

// 拒絕時要讓交易回滾，也不能留下收據，所以用例外帶出回應。
class ImportRejected extends Error {
  constructor(readonly response: Response) {
    super("import rejected");
  }
}

type BackupRecord = Record<string, unknown>;

/** 2026-11-25 前的備份只有單一 day_of_month，還原時轉成每月幾號的一天。 */
function upgradeBackupRow(table: string, row: BackupRecord): BackupRecord {
  // 2026-12 以前的備份沒有排序值；補 0 後同值依名稱排，順序和當時看到的一樣。
  if ((table === "categories" || table === "payment_sources") && row.sort_order === undefined) return { ...row, sort_order: 0 };
  if (table !== "plans" || row.days_of_month !== undefined) return row;
  return { ...row, schedule: "monthly", days_of_month: row.day_of_month === undefined || row.day_of_month === null ? [] : [row.day_of_month] };
}

function backupArray(content: BackupRecord, table: string): BackupRecord[] {
  if (table === "refund_allocations") {
    return ((content.refunds as BackupRecord[] | undefined) ?? []).flatMap((refund) =>
      ((refund.allocations as BackupRecord[] | undefined) ?? []).map((allocation) => ({ ...allocation, refund_id: refund.refund_id })),
    );
  }
  if (table === "category_budgets") {
    return ((content.budgets as BackupRecord[] | undefined) ?? []).flatMap((budget) =>
      ((budget.categoryBudgets as BackupRecord[] | undefined) ?? []).map((categoryBudget) => ({ ...categoryBudget, budget_id: budget.budget_id })),
    );
  }
  if (table === "plan_status_changes" || table === "plan_periods") {
    const key = table === "plan_status_changes" ? "statusChanges" : "periods";
    return ((content.plans as BackupRecord[] | undefined) ?? []).flatMap((plan) =>
      ((plan[key] as BackupRecord[] | undefined) ?? []).map((related) => ({ ...related, plan_id: plan.plan_id })),
    );
  }
  if (table === "statement_import_rows") {
    return ((content.statementImports as BackupRecord[] | undefined) ?? []).flatMap((batch) =>
      ((batch.rows as BackupRecord[] | undefined) ?? []).map((row) => ({ ...row, batch_id: batch.batch_id })),
    );
  }
  const key = BACKUP_ARRAY_BY_TABLE[table];
  const values = content[key];
  if (!Array.isArray(values)) return [];
  return values as BackupRecord[];
}

export const POST = withLedger(async (request, ledgerContext, context: RouteContext<"/api/v1/data-imports/[importId]/confirm">) => {
  const { importId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) {
    return jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在");
  }

const finish = async (tx: Prisma.TransactionClient, dataImport: Parameters<typeof dataImportResponse>[0]) => ({
  body: JSON.parse(JSON.stringify(await dataImportResponse(dataImport, tx))) as Prisma.InputJsonValue,
  targetType: "data_import",
  targetId: dataImport.id,
});
const eventKey = request.headers.get("idempotency-key") ?? undefined;
try {
  return idempotentResponse(await writeOnce(ledgerContext.ledger.id, eventKey, "POST /data-imports/confirm", { importId }, async (tx) => {
  await tx.$queryRaw`SELECT import_id FROM data_imports WHERE import_id = ${importId}::uuid AND ledger_id = ${ledgerContext.ledger.id}::uuid FOR UPDATE`;
  const dataImport = await tx.dataImport.findFirst({ where: { id: importId, ledgerId: ledgerContext.ledger.id } });
  if (!dataImport) throw new ImportRejected(jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在"));
  if (dataImport.status !== "previewing") throw new ImportRejected(jsonError(409, "DATA_IMPORT_CLOSED", "匯入作業已結束"));
  if (dataImport.kind === "prototype") {
    const imported = await importPrototype(tx, ledgerContext.ledger.id, dataImport);
    if (imported.error) throw new ImportRejected(jsonError(imported.error.status, imported.error.code, imported.error.message));
    return finish(tx, imported.dataImport);
  }
  if (dataImport.kind !== "full_backup") throw new ImportRejected(jsonError(422, "BACKUP_INVALID", "備份內容損壞"));

  const content = dataImport.originalContent as unknown as BackupRecord;
  const transactions = (content.transactions as BackupRecord[] | undefined) ?? [];
  const sourceCount = transactions.length;
  const sourceTotal = transactions.reduce((sum, transaction) => sum + Number(transaction.amount), 0);

  await tx.ledger.update({ where: { id: ledgerContext.ledger.id }, data: {
    defaultCategoryId: null, defaultPaymentSourceId: null, defaultPaymentMethod: null,
  } });
  for (const table of BACKUP_DELETE_ORDER) {
    await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE ledger_id = $1::uuid`, ledgerContext.ledger.id);
  }

  for (const table of BACKUP_INSERT_ORDER) {
    const rows = backupArray(content, table).map((row) => ({ ...upgradeBackupRow(table, row), ledger_id: ledgerContext.ledger.id }));
    if (rows.length === 0) continue;
    const columns = await tx.$queryRawUnsafe<Array<{ column_name: string }>>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
      table,
    );
    const quotedColumns = columns.map(({ column_name }) => `"${column_name}"`).join(", ");
    await tx.$executeRawUnsafe(
      `INSERT INTO "${table}" (${quotedColumns}) SELECT ${quotedColumns} FROM jsonb_populate_recordset(NULL::"${table}", $1::jsonb)`,
      JSON.stringify(rows),
    );
  }

  const ledgerData = (content.ledger ?? {}) as BackupRecord;
  await tx.ledger.update({ where: { id: ledgerContext.ledger.id }, data: {
    defaultCategoryId: (ledgerData.default_category_id ?? ledgerData.defaultCategoryId ?? null) as string | null,
    defaultPaymentSourceId: (ledgerData.default_payment_source_id ?? ledgerData.defaultPaymentSourceId ?? null) as string | null,
    defaultPaymentMethod: (ledgerData.default_payment_method ?? ledgerData.defaultPaymentMethod ?? null) as "cash" | "credit_card" | "bank_transfer" | "other" | null,
    paymentMethodOrder: orderedPaymentMethods(Array.isArray(ledgerData.paymentMethodOrder) ? ledgerData.paymentMethodOrder as string[] : []),
  } });

  const imported = await tx.transaction.aggregate({ where: { ledgerId: ledgerContext.ledger.id }, _count: { _all: true }, _sum: { amount: true } });
  const importedCount = imported._count._all;
  const importedTotal = imported._sum.amount ?? 0;
  const source = { transactionCount: sourceCount, transactionTotal: sourceTotal };
  const importedTotals = { transactionCount: importedCount, transactionTotal: importedTotal };
  const completed = await tx.dataImport.update({ where: { id: dataImport.id }, data: {
    status: "completed",
    completedAt: new Date(),
    version: { increment: 1 },
    diffReport: { source, imported: importedTotals, differences: importDifferences(source, importedTotals) },
  } });
  return finish(tx, completed);
  }, 200));
} catch (error) {
  if (error instanceof ImportRejected) return error.response;
  throw error;
}
});
