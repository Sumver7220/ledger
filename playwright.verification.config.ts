import "dotenv/config";
import { defineConfig } from "@playwright/test";
process.env.LEDGER_TEST = "1";
const baseURL = "http://localhost:3170";
export default defineConfig({
  testDir: "tests/verification", outputDir: "test-results/verification/artifacts", workers: 1, fullyParallel: false, timeout: 90_000,
  reporter: [["list"], ["json", { outputFile: "test-results/verification/report.json" }]],
  globalSetup: "./tests/e2e/shared/start-ui-server.ts",
  use: { baseURL, viewport: { width: 1440, height: 1000 }, trace: "retain-on-failure" },
});
