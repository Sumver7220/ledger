// 後端 BDD：直接讀 truth 的後端 feature，不複製、不建 symlink。
// TypeScript 由 npm script 的 `node --import tsx` 載入。
// 測試一律走 TEST_DATABASE_URL（LEDGER_TEST=1）；被測伺服器由 support hooks 啟動。
import "dotenv/config";

process.env.LEDGER_TEST = "1";

const cucumberConfig = {
  paths: ["specs/truth/features/backend/**/*.feature"],
  import: ["tests/e2e/backend/**/*.ts"],
  format: ["progress-bar"],
  formatOptions: { snippetInterface: "async-await" },
};

export default cucumberConfig;
