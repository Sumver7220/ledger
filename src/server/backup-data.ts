export const BACKUP_TABLES = [
  ["categories", "categories"],
  ["paymentSources", "payment_sources"],
  ["counterparties", "counterparties"],
  ["transactions", "transactions"],
  ["refunds", "refunds"],
  ["refundAllocations", "refund_allocations"],
  ["debts", "debts"],
  ["settlements", "settlements"],
  ["budgets", "monthly_budgets"],
  ["categoryBudgets", "category_budgets"],
  ["plans", "plans"],
  ["planStatusChanges", "plan_status_changes"],
  ["planPeriods", "plan_periods"],
  ["statementImports", "statement_imports"],
  ["statementImportRows", "statement_import_rows"],
] as const;

export const BACKUP_DELETE_ORDER = [
  "statement_import_rows", "statement_imports", "plan_periods", "plan_status_changes", "plans",
  "category_budgets", "monthly_budgets", "settlements", "refund_allocations", "debts", "refunds",
  "transactions", "counterparties", "categories", "payment_sources",
] as const;

export const BACKUP_INSERT_ORDER = [
  "categories", "payment_sources", "counterparties", "transactions", "refunds", "debts", "settlements",
  "refund_allocations", "monthly_budgets", "category_budgets", "plans", "plan_status_changes", "plan_periods",
  "statement_imports", "statement_import_rows",
] as const;

export const BACKUP_ARRAY_BY_TABLE: Record<string, string> = {
  categories: "categories",
  payment_sources: "paymentSources",
  counterparties: "counterparties",
  transactions: "transactions",
  refunds: "refunds",
  refund_allocations: "refundAllocations",
  debts: "debts",
  settlements: "settlements",
  monthly_budgets: "budgets",
  category_budgets: "categoryBudgets",
  plans: "plans",
  plan_status_changes: "planStatusChanges",
  plan_periods: "planPeriods",
  statement_imports: "statementImports",
  statement_import_rows: "statementImportRows",
};
