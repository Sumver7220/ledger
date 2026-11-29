// DSL `"{頁面}"` 的頁面名稱 → 網址（`正在 "{頁面}"` 直接前往該頁）。
export const PAGE_PATHS: Record<string, string> = {
  總覽: "/overview",
  所有紀錄: "/records",
  往來款: "/balances",
  // 預算頁以月份為路徑；測試時鐘的本月為 2026 年 11 月（前端 dsl.md 共通約定：今天）。
  預算: "/budgets/2026-11",
  分析: "/analysis",
  固定與分期: "/scheduled",
  帳單對帳: "/reconcile",
  旅行: "/trips",
  設定: "/settings",
};

export { OverviewPage } from "./overview.page";
export { RecordsPage } from "./records.page";
export { TransactionPage } from "./transaction.page";
export { BalancesPage } from "./balances.page";
export { BalancePage } from "./balance.page";
export { BudgetPage } from "./budget.page";
export { AnalysisPage } from "./analysis.page";
export { ScheduledPage } from "./scheduled.page";
export { ReconcilePage } from "./reconcile.page";
export { SettingsPage } from "./settings.page";
export { DataImportPage } from "./data-import.page";
