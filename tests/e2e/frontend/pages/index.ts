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
  // 設定的子頁：頁面名稱就是子頁標題。
  記帳預設值: "/settings/defaults",
  分類: "/settings/categories",
  付款來源: "/settings/payment-sources",
  付款方式: "/settings/payment-methods",
  "iPhone 捷徑": "/settings/shortcut",
  互相查看: "/settings/partner",
  邀請註冊: "/settings/invite",
  資料與備份: "/settings/data",
};

/** 設定子頁：從設定總覽點對應那一列進入。 */
export const SETTINGS_SUBPAGES = new Set(["記帳預設值", "分類", "付款來源", "付款方式", "iPhone 捷徑", "互相查看", "邀請註冊", "資料與備份"]);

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
