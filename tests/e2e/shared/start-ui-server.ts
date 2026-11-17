import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import type { FullConfig } from "@playwright/test";

// 直接持有自己啟動的 Node 程序；不依賴 Windows taskkill 的跨程序樹查詢權限。
export default async function startUiServer(config: FullConfig) {
  const baseURL = config.projects[0]!.use.baseURL!;
  const port = new URL(baseURL).port;
  try { await fetch(`${baseURL}/sign-in`, { signal: AbortSignal.timeout(600) }); throw new Error(`Port ${port} is already in use.`); }
  catch (error) { if (error instanceof Error && error.message.startsWith("Port ")) throw error; }
  mkdirSync("test-results/servers", { recursive: true });
  const log = createWriteStream(`test-results/servers/${port}.log`);
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", port], {
    env: { ...process.env, LEDGER_TEST: "1", BETTER_AUTH_URL: baseURL, SHORTCUT_INSTALL_URL: "https://www.icloud.com/shortcuts/ledger-test" }, stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.pipe(log); child.stderr.pipe(log);
  const stop = async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([new Promise<void>((resolve) => child.once("exit", () => resolve())), new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    log.end();
  };
  try {
    for (let attempt = 0; attempt < 900; attempt++) {
      if (child.exitCode !== null) throw new Error(`Test server exited; inspect test-results/servers/${port}.log`);
      try { const response = await fetch(`${baseURL}/api/test/clock`, { signal: AbortSignal.timeout(1000) }); if (response.ok) return stop; } catch { /* 等第一次 route 編譯完成。 */ }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`Test server did not start; inspect test-results/servers/${port}.log`);
  } catch (error) { await stop(); throw error; }
}
