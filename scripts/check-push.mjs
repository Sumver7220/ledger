// 推送 main 前的檢查（.githooks/pre-push 會呼叫，也可以自己執行 npm run check:push）。
// 前端測試太久，不放在這裡，合併前另外跑。
import { spawn } from "node:child_process";

const node = process.execPath;
const quick = [
  ["lint", ["node_modules/eslint/bin/eslint.js"]],
  ["型別", ["node_modules/typescript/bin/tsc", "--noEmit"]],
  ["單元測試", ["scripts/run-vitest.mjs", "run"]],
  ["合約產生檔", ["node_modules/openapi-typescript/bin/cli.js", "specs/truth/contracts/openapi.yaml", "-o", "src/contracts/api.ts", "--check"]],
  ["規格檔", ["scripts/check-specs.mjs"]],
  ["私人內容", ["scripts/check-private.mjs"]],
];
const backend = ["後端測試", ["--import", "tsx", "scripts/with-test-database.ts", "--workers", "auto", "--", node, "--import", "tsx", "node_modules/@cucumber/cucumber/bin/cucumber.js", "--exit"]];

function run([name, args]) {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(node, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", (error) => { output += error.message; });
    child.on("close", (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`${code === 0 ? "通過" : "失敗"}  ${name}（${seconds} 秒）`);
      if (code !== 0) {
        console.log(output.split("\n").slice(-60).join("\n"));
        if (/ECONNREFUSED|未設定 TEST_DATABASE_URL/.test(output)) console.log("連不上測試資料庫：請先啟動本機 PostgreSQL，並確認 .env 的 TEST_DATABASE_URL。");
      }
      resolve(code === 0);
    });
  });
}

// 前面幾項互不影響，同時跑；都過了才跑最耗資源的後端測試。
const passed = (await Promise.all(quick.map(run))).every(Boolean) && (await run(backend));
if (!passed) {
  console.log("\n檢查沒有全部通過。");
  process.exit(1);
}
