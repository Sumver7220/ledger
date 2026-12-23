import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { BACKUP_TABLES } from "@/features/data-transfer/server/backup-data";

export const GET = withLedger(async (request, context) => {

  const [ledger, ...tables] = await Promise.all([
    prisma.ledger.findUnique({ where: { id: context.ledger.id }, select: {
      defaultCategoryId: true, defaultPaymentMethod: true, defaultPaymentSourceId: true, paymentMethodOrder: true,
    } }),
    ...BACKUP_TABLES.map(([, table]) => prisma.$queryRawUnsafe<Record<string, unknown>[]>(
      `SELECT * FROM "${table}" WHERE ledger_id = $1::uuid ORDER BY 1`, context.ledger.id,
    )),
  ]);
  const backup: Record<string, unknown> = {
    format: "personal-ledger-backup",
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    ledger: {
      defaultCategoryId: ledger?.defaultCategoryId ?? null,
      defaultPaymentMethod: ledger?.defaultPaymentMethod ?? null,
      defaultPaymentSourceId: ledger?.defaultPaymentSourceId ?? null,
      paymentMethodOrder: ledger?.paymentMethodOrder ?? [],
    },
  };
  BACKUP_TABLES.forEach(([key], index) => { backup[key] = tables[index]; });
  const refundAllocations = (backup.refundAllocations as Array<Record<string, unknown>> | undefined) ?? [];
  backup.refunds = ((backup.refunds as Array<Record<string, unknown>> | undefined) ?? []).map((refund) => ({
    ...refund,
    allocations: refundAllocations.filter((allocation) => allocation.refund_id === refund.refund_id),
  }));
  const categoryBudgets = (backup.categoryBudgets as Array<Record<string, unknown>> | undefined) ?? [];
  backup.budgets = ((backup.budgets as Array<Record<string, unknown>> | undefined) ?? []).map((budget) => ({
    ...budget,
    categoryBudgets: categoryBudgets.filter((categoryBudget) => categoryBudget.budget_id === budget.budget_id),
  }));
  const statusChanges = (backup.planStatusChanges as Array<Record<string, unknown>> | undefined) ?? [];
  const periods = (backup.planPeriods as Array<Record<string, unknown>> | undefined) ?? [];
  backup.plans = ((backup.plans as Array<Record<string, unknown>> | undefined) ?? []).map((plan) => ({
    ...plan,
    statusChanges: statusChanges.filter((change) => change.plan_id === plan.plan_id),
    periods: periods.filter((period) => period.plan_id === plan.plan_id),
  }));
  const statementRows = (backup.statementImportRows as Array<Record<string, unknown>> | undefined) ?? [];
  backup.statementImports = ((backup.statementImports as Array<Record<string, unknown>> | undefined) ?? []).map((batch) => ({
    ...batch,
    rows: statementRows.filter((row) => row.batch_id === batch.batch_id),
  }));
  delete backup.refundAllocations;
  delete backup.categoryBudgets;
  delete backup.planStatusChanges;
  delete backup.planPeriods;
  delete backup.statementImportRows;
  return Response.json(backup, {
    headers: { "content-disposition": `attachment; filename="personal-ledger-backup-${new Date().toISOString().slice(0, 10)}.json"` },
  });
});
