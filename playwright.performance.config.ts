import "dotenv/config";
import { defineConfig } from "@playwright/test";

// 效能量測專用（specs/changes/2026-11-15-monthly-spending.md）：與功能驗證分開，一律關閉 trace／截圖／錄影，單一 worker、不並行。
// 失敗時的診斷由測試自己保存（網址、網路、主控台與頁面錯誤、截圖），不靠 trace。
// PERF_SERVER=production：隔離資料庫上的 next build + next start（不開測試模式，時鐘為真實時間）；預設為 Next dev。
process.env.LEDGER_TEST = "1"; // 只給測試程序本身的 prisma 連到隔離資料庫；production 伺服器子程序不帶它。
const production = process.env.PERF_SERVER === "production";
const baseURL = `http://localhost:${production ? 3175 : 3174}`;
export default defineConfig({
  testDir: "tests/performance", outputDir: "test-results/performance/artifacts", workers: 1, fullyParallel: false, timeout: 1_800_000,
  reporter: [["list"], ["json", { outputFile: `test-results/performance/report-${production ? "production" : "dev"}.json` }]],
  globalSetup: "./tests/performance/start-perf-server.ts",
  use: { baseURL, viewport: { width: 1440, height: 1000 }, trace: "off", screenshot: "off", video: "off" },
});
