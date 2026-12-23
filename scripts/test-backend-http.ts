import { spawnSync } from "node:child_process";

// 後端測試平常直接呼叫 API 函式。這裡挑幾條規則真的經過 next dev 與 HTTP 再跑一次，
// 守住路由對應、網址參數、cookie、標頭與檔案上傳。要換規則時改這份清單。
const RULES = ["@LN-B01", "@TX-B63", "@SC-B16", "@TR-B01", "@BL-B01", "@PT-B01", "@IM-B01"];

const args = ["--import", "tsx", "scripts/with-test-database.ts", "--", process.execPath, "--import", "tsx", "node_modules/@cucumber/cucumber/bin/cucumber.js", "--exit", "--tags", RULES.join(" or ")];
const result = spawnSync(process.execPath, args, { stdio: "inherit", env: { ...process.env, LEDGER_TEST_HTTP: "1" } });
process.exit(result.status ?? 1);
