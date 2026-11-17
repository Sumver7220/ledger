import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";

// 被測伺服器：預設在 3100 啟動 `next dev`（LEDGER_TEST=1，連測試資料庫）。
// 已有伺服器時設定 LEDGER_TEST_BASE_URL，就沿用不另外啟動。
const PORT = Number(process.env.LEDGER_TEST_PORT ?? 3160);
export const baseUrl = process.env.LEDGER_TEST_BASE_URL ?? `http://localhost:${PORT}`;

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
