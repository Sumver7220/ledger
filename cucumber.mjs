// 後端 BDD：直接讀 truth 的後端 feature，不複製、不建 symlink。
// TypeScript 由 npm script 的 `node --import tsx` 載入。
// 測試一律走 TEST_DATABASE_URL（LEDGER_TEST=1）；API 直接在測試程序內呼叫，不啟動伺服器。
import "dotenv/config";

process.env.LEDGER_TEST = "1";
// 登入會檢查來源網址，要和 tests/e2e/backend/support/server.ts 的 baseUrl 相同。
process.env.BETTER_AUTH_URL = process.env.LEDGER_TEST_BASE_URL ?? `http://localhost:${process.env.LEDGER_TEST_PORT ?? 3160}`;

// with-test-database.ts --workers 會替每個 worker 準備一個資料庫。走 HTTP 時只有一個伺服器，不能並行。
const workers = process.env.LEDGER_TEST_HTTP === "1" ? 1 : JSON.parse(process.env.LEDGER_TEST_WORKER_URLS ?? "[]").length;

const cucumberConfig = {
  paths: ["specs/truth/features/backend/**/*.feature"],
  // worker-database.ts 要最先載入：其他檔案一載入就會連資料庫。
  import: ["tests/e2e/backend/support/worker-database.ts", "tests/e2e/backend/**/*.ts"],
  parallel: workers > 1 ? workers : 0,
  format: ["progress-bar", ["./tests/e2e/backend/support/require-scenarios.mjs", "test-results/backend-scenarios.txt"]],
  formatOptions: { snippetInterface: "async-await" },
};

export default cucumberConfig;
