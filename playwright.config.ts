import { defineConfig, devices } from "@playwright/test";
import { defineBddConfig } from "playwright-bdd";

// 前端 BDD：直接讀 truth 的前端 feature；測試伺服器連 TEST_DATABASE_URL（LEDGER_TEST=1）。
import "dotenv/config";

process.env.LEDGER_TEST = "1";

const port = 3200;
const baseURL = `http://localhost:${port}`;

const testDir = defineBddConfig({
  features: "specs/truth/features/frontend/**/*.feature",
  featuresRoot: "specs/truth/features/frontend",
  steps: "tests/e2e/frontend/**/*.ts",
  outputDir: ".features-gen",
});

export default defineConfig({
  testDir,
  globalSetup: "./tests/e2e/shared/start-ui-server.ts",
  outputDir: "test-results/bdd-frontend",
  // 各 scenario 共用同一個測試資料庫並在開始時清空，只能序列執行。
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 } } }],
});
