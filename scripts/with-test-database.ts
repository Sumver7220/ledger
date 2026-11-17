import "dotenv/config";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import pg from "pg";
import { resolveDatabaseUrl } from "../src/server/db/database-url";

// 每次驗證建立全新的資料庫；既有 TEST_DATABASE_URL 只用於連線建立／刪除它。
// BDD 的 truncateAll 只允許在此 runner 建立的資料庫內執行。
process.env.LEDGER_TEST = "1";
const source = resolveDatabaseUrl();
const name = `ledger_verify_${randomUUID().replaceAll("-", "")}`;
if (!/^ledger_verify_[a-f0-9]{32}$/.test(name)) throw new Error("Invalid verification database name");
const pool = new pg.Pool({ connectionString: source });
let created = false;
const distDir = `.next-verify-${name.slice(-8)}`;
// Next 會把本次 distDir 的型別路徑寫進這兩個檔；結束時還原成執行前的內容。
const restoredFiles = ["tsconfig.json", "next-env.d.ts"].flatMap((file) => (existsSync(file) ? [{ file, content: readFileSync(file, "utf8") }] : []));

function cleanupBuildArtifacts() {
  try {
    rmSync(distDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    console.warn(`Could not remove ${distDir}: ${error instanceof Error ? error.message : String(error)}`);
  }
  for (const { file, content } of restoredFiles) {
    try {
      if (readFileSync(file, "utf8") !== content) writeFileSync(file, content);
    } catch (error) {
      console.warn(`Could not restore ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<void>((resolve, reject) => {
    const npmCli = process.env.npm_execpath;
    const isNpm = command === "npm" || command === "npx";
    if (isNpm && (!npmCli || !existsSync(npmCli))) { reject(new Error("Invoke the verification runner through npm run.")); return; }
    const child = spawn(isNpm ? process.execPath : command, isNpm ? [npmCli!, ...(command === "npx" ? ["exec", "--"] : []), ...args] : args, { env, stdio: "inherit", shell: false });
    const interrupt = () => child.kill("SIGTERM");
    process.once("SIGINT", interrupt);
    child.once("error", reject);
    child.once("exit", (code) => { process.removeListener("SIGINT", interrupt); if (code === 0) resolve(); else reject(new Error(`Verification command exited with ${code}`)); });
  });
}

async function main() {
try {
  await pool.query(`CREATE DATABASE "${name}"`);
  created = true;
  mkdirSync("test-results/db-runs", { recursive: true });
  writeFileSync(`test-results/db-runs/${name}.json`, JSON.stringify({ name, createdAt: new Date().toISOString(), dropped: false }));
  const url = new URL(source);
  url.pathname = `/${name}`;
  const env = { ...process.env, TEST_DATABASE_URL: url.toString(), LEDGER_TEST_ALLOW_RESET: "1", LEDGER_TEST_DIST_DIR: distDir };
  console.log("Created an isolated verification database.");
  await run("npx", ["prisma", "migrate", "deploy"], env);
  const args = process.argv.slice(2).filter((value, index) => index !== 0 || value !== "--");
  if (!args.length || args.some((arg) => /[\0\r\n]/.test(arg))) throw new Error("Pass one verification command after --");
  await run(args[0]!, args.slice(1), env);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Verification failed");
  process.exitCode = 1;
} finally {
  cleanupBuildArtifacts();
  if (created) {
    await pool.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    writeFileSync(`test-results/db-runs/${name}.json`, JSON.stringify({ name, dropped: true }));
    console.log("Removed only this run's isolated verification database.");
  }
  await pool.end();
}
}
void main().catch(() => { console.error("Could not clean up the isolated verification database."); process.exitCode = 1; });
