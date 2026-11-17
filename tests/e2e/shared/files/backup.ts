// 備份 JSON 產生器的外層格式；內容陣列由各句 stepdef 依 DataTable 與預設參數決定。

/** 原型備份：比照 prototype/index.html 的 exportBackup（schemaVersion 1、沒有 format）。 */
export interface PrototypeBackupParts {
  tx?: unknown[];
  rec?: unknown[];
  inst?: unknown[];
  budgets?: unknown;
  prefs?: unknown;
}

export function buildPrototypeBackup(parts: PrototypeBackupParts, exportedAt = "2026-11-20T08:00:00.000Z"): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt,
      tx: parts.tx ?? [],
      rec: parts.rec ?? [],
      inst: parts.inst ?? [],
      budgets: parts.budgets ?? null,
      prefs: parts.prefs ?? null,
    },
    null,
    2,
  );
}

/** 正式版完整備份：format `personal-ledger-backup`、schemaVersion 2（contract `FullBackup`）。 */
export interface FullBackupParts {
  ledger?: Record<string, unknown>;
  categories?: unknown[];
  paymentSources?: unknown[];
  counterparties?: unknown[];
  transactions?: unknown[];
  refunds?: unknown[];
  debts?: unknown[];
  settlements?: unknown[];
  budgets?: unknown[];
  plans?: unknown[];
  statementImports?: unknown[];
}

export function buildFullBackup(parts: FullBackupParts, exportedAt = "2026-11-20T08:00:00.000Z"): string {
  return JSON.stringify(
    {
      format: "personal-ledger-backup",
      schemaVersion: 2,
      exportedAt,
      ledger: parts.ledger ?? {},
      categories: parts.categories ?? [],
      paymentSources: parts.paymentSources ?? [],
      counterparties: parts.counterparties ?? [],
      transactions: parts.transactions ?? [],
      refunds: parts.refunds ?? [],
      debts: parts.debts ?? [],
      settlements: parts.settlements ?? [],
      budgets: parts.budgets ?? [],
      plans: parts.plans ?? [],
      statementImports: parts.statementImports ?? [],
    },
    null,
    2,
  );
}
