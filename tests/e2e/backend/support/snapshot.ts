import { isDeepStrictEqual } from "node:util";
import { query } from "../../shared/db";

// 操作前快照涵蓋的帳務表（後端 dsl.md 共通約定）。
export const SNAPSHOT_TABLES = [
  "transactions",
  "refunds",
  "refund_allocations",
  "debts",
  "settlements",
  "counterparties",
  "categories",
  "payment_sources",
  "monthly_budgets",
  "category_budgets",
  "plans",
  "plan_status_changes",
  "plan_periods",
  "statement_imports",
  "statement_import_rows",
  "data_imports",
  "data_import_mappings",
  "ledgers",
] as const;

export type Snapshot = Record<(typeof SNAPSHOT_TABLES)[number], Record<string, unknown>[]>;

export async function takeSnapshot(ledgerId: string): Promise<Snapshot> {
  const snapshot = {} as Snapshot;
  for (const table of SNAPSHOT_TABLES) {
    snapshot[table] = await query(`SELECT * FROM "${table}" WHERE ledger_id = $1::uuid ORDER BY 1`, [ledgerId]);
  }
  return snapshot;
}

/** 回傳內容不同的表名；空陣列代表逐表相同。 */
export function changedTables(before: Snapshot, after: Snapshot): string[] {
  return SNAPSHOT_TABLES.filter((table) => !isDeepStrictEqual(before[table], after[table]));
}
