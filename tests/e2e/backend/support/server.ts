import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";

// 後端測試預設直接呼叫 API 函式（見 app.ts），不啟動伺服器。
// LEDGER_TEST_HTTP=1 時才啟動 `next dev`，用來確認真的經過 HTTP 結果也相同；
// 已有伺服器時設定 LEDGER_TEST_BASE_URL，就沿用不另外啟動。
const PORT = Number(process.env.LEDGER_TEST_PORT ?? 3160);
export const baseUrl = process.env.LEDGER_TEST_BASE_URL ?? `http://localhost:${PORT}`;

export const usesHttpServer = process.env.LEDGER_TEST_HTTP === "1" || Boolean(process.env.LEDGER_TEST_BASE_URL);

let server: ChildProcess | undefined;

async function isUp(): Promise<boolean> {
  try {
    await fetch(`${baseUrl}/api/test/clock`);
    return true;
  } catch {
    return false;
  }
}

export async function startServer(): Promise<void> {
  if (process.env.LEDGER_TEST_BASE_URL) return;
  if (await isUp()) throw new Error(`Test port ${PORT} is already in use; refusing to reuse an unknown server.`);
  mkdirSync("test-results", { recursive: true });
  const log = createWriteStream("test-results/backend-server.log");
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(PORT)], {
    env: { ...process.env, LEDGER_TEST: "1", LEDGER_TEST_DIST_DIR: process.env.LEDGER_TEST_DIST_DIR ?? ".next-test", BETTER_AUTH_URL: baseUrl },
  });
  server.stdout?.pipe(log);
  server.stderr?.pipe(log);
  for (let i = 0; i < 180; i++) {
    if (await isUp()) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("測試伺服器 180 秒內沒有啟動，請看 test-results/backend-server.log");
}

export async function stopServer(): Promise<void> {
  if (!server?.pid) return;
  server.kill("SIGTERM");
  server = undefined;
}
