import "dotenv/config";
import { defineConfig } from "@playwright/test";

// README 用的畫面截圖：npm run screenshots。全部是假資料，跑在獨立的測試資料庫。
process.env.LEDGER_TEST = "1";
export default defineConfig({
  testDir: ".", outputDir: "../../test-results/screenshots", workers: 1, timeout: 120_000,
  reporter: "list",
  globalSetup: "../e2e/shared/start-ui-server.ts",
  use: { baseURL: "http://localhost:3190" },
});
