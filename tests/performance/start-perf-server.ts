import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import type { FullConfig } from "@playwright/test";
import startUiServer from "../e2e/shared/start-ui-server";

// 預設沿用測試用 Next dev。PERF_SERVER=production 時改在 runner 建立的隔離資料庫上 next build + next start：
// 正式模式不允許 LEDGER_TEST（決策 005），所以子程序移除測試模式變數，並把 DATABASE_URL 指向隔離資料庫；
// 只接受 ledger_verify_<32 hex> 這種 runner 建立的資料庫名稱，避免連到開發或正式資料庫。
export default async function startPerfServer(config: FullConfig) {
  if (process.env.PERF_SERVER !== "production") return startUiServer(config);
  const baseURL = config.projects[0]!.use.baseURL!;
  const port = new URL(baseURL).port;
  const database = process.env.TEST_DATABASE_URL;
  if (!database || !/^\/ledger_verify_[a-f0-9]{32}$/.test(new URL(database).pathname)) throw new Error("PERF_SERVER=production 只能在隔離驗證資料庫上執行（以 PERF_SERVER=production 執行 npm run test:performance）。");
  try { await fetch(`${baseURL}/sign-in`, { signal: AbortSignal.timeout(600) }); throw new Error(`Port ${port} is already in use.`); }
  catch (error) { if (error instanceof Error && error.message.startsWith("Port ")) throw error; }

  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production", DATABASE_URL: database, BETTER_AUTH_URL: baseURL, SHORTCUT_INSTALL_URL: "https://www.icloud.com/shortcuts/ledger-test" };
  for (const key of ["LEDGER_TEST", "LEDGER_TEST_ALLOW_RESET", "TEST_DATABASE_URL"]) delete env[key];
  mkdirSync("test-results/servers", { recursive: true });
  const log = createWriteStream(`test-results/servers/${port}-production.log`);
  const run = (args: string[]) => {
    const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
    return child;
  };
  const build = run(["build"]);
  const code = await new Promise<number | null>((resolve) => build.once("exit", resolve));
  if (code !== 0) { log.end(); throw new Error(`next build failed; inspect test-results/servers/${port}-production.log`); }

  const child = run(["start", "-p", port]);
  const stop = async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([new Promise<void>((resolve) => child.once("exit", () => resolve())), new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    log.end();
  };
  try {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (child.exitCode !== null) throw new Error(`Production server exited; inspect test-results/servers/${port}-production.log`);
      try { if ((await fetch(`${baseURL}/sign-in`, { signal: AbortSignal.timeout(1000) })).ok) return stop; } catch { /* 等伺服器開始接受連線。 */ }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`Production server did not start; inspect test-results/servers/${port}-production.log`);
  } catch (error) { await stop(); throw error; }
}
