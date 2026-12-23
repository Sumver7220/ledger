import type { Prisma } from "@/generated/prisma/client";
import { orderedPaymentMethods } from "@/shared/domain/display-order";
import { DomainError } from "@/shared/domain/errors";
import { writeOnce } from "@/shared/server/idempotent-write";
import { importDifferences } from "@/features/data-transfer/domain/import-diff";
import { BACKUP_ARRAY_BY_TABLE, BACKUP_DELETE_ORDER, BACKUP_INSERT_ORDER } from "./backup-data";
import { dataImportResponse, lockPreviewingImport } from "./data-imports";
import { importPrototype } from "./prototype-imports";

type Tx = Prisma.TransactionClient;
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

/** 清掉帳本現有的資料，換成備份的內容。 */
async function replaceLedger(tx: Tx, ledgerId: string, content: BackupRecord) {
  await tx.ledger.update({ where: { id: ledgerId }, data: {
    defaultCategoryId: null, defaultPaymentSourceId: null, defaultPaymentMethod: null,
  } });
  for (const table of BACKUP_DELETE_ORDER) {
    await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE ledger_id = $1::uuid`, ledgerId);
  }

  for (const table of BACKUP_INSERT_ORDER) {
    const rows = backupArray(content, table).map((row) => ({ ...upgradeBackupRow(table, row), ledger_id: ledgerId }));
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
  await tx.ledger.update({ where: { id: ledgerId }, data: {
    defaultCategoryId: (ledgerData.default_category_id ?? ledgerData.defaultCategoryId ?? null) as string | null,
    defaultPaymentSourceId: (ledgerData.default_payment_source_id ?? ledgerData.defaultPaymentSourceId ?? null) as string | null,
    defaultPaymentMethod: (ledgerData.default_payment_method ?? ledgerData.defaultPaymentMethod ?? null) as "cash" | "credit_card" | "bank_transfer" | "other" | null,
    paymentMethodOrder: orderedPaymentMethods(Array.isArray(ledgerData.paymentMethodOrder) ? ledgerData.paymentMethodOrder as string[] : []),
  } });
}

async function restoreBackup(tx: Tx, ledgerId: string, dataImport: { id: string; originalContent: Prisma.JsonValue }) {
  const content = dataImport.originalContent as unknown as BackupRecord;
  const transactions = (content.transactions as BackupRecord[] | undefined) ?? [];
  const source = { transactionCount: transactions.length, transactionTotal: transactions.reduce((sum, transaction) => sum + Number(transaction.amount), 0) };
  await replaceLedger(tx, ledgerId, content);
  const totals = await tx.transaction.aggregate({ where: { ledgerId }, _count: { _all: true }, _sum: { amount: true } });
  const imported = { transactionCount: totals._count._all, transactionTotal: totals._sum.amount ?? 0 };
  return tx.dataImport.update({ where: { id: dataImport.id }, data: {
    status: "completed",
    completedAt: new Date(),
    version: { increment: 1 },
    diffReport: { source, imported, differences: importDifferences(source, imported) },
  } });
}

/** 確認匯入：還原完整備份，或把原型資料加進帳本。中途失敗時整批不變。 */
export async function confirmDataImport(ledgerId: string, importId: string, eventKey?: string) {
  return writeOnce(ledgerId, eventKey, "POST /data-imports/confirm", { importId }, async (tx) => {
    const dataImport = await lockPreviewingImport(tx, ledgerId, importId);
    if (dataImport.kind !== "prototype" && dataImport.kind !== "full_backup") throw new DomainError("BACKUP_INVALID");
    const completed = dataImport.kind === "prototype"
      ? await importPrototype(tx, ledgerId, dataImport)
      : await restoreBackup(tx, ledgerId, dataImport);
    return {
      body: JSON.parse(JSON.stringify(await dataImportResponse(completed, tx))) as Prisma.InputJsonValue,
      targetType: "data_import",
      targetId: completed.id,
    };
  }, 200);
}
