import "dotenv/config";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import pg from "pg";
import { resolveDatabaseUrl } from "../src/shared/server/db/database-url";

// 每次驗證建立全新的資料庫；既有 TEST_DATABASE_URL 只用於連線建立／刪除它。
// BDD 的 resetDatabase 只允許在此 runner 建立的資料庫內執行。
process.env.LEDGER_TEST = "1";
const source = resolveDatabaseUrl();
const newName = () => `ledger_verify_${randomUUID().replaceAll("-", "")}`;
const name = newName();
const pool = new pg.Pool({ connectionString: source });
/** 這次執行建立、結束時要刪掉的資料庫。 */
const created: string[] = [];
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

async function createDatabase(database: string, template?: string) {
  if (!/^ledger_verify_[a-f0-9]{32}$/.test(database)) throw new Error("Invalid verification database name");
  await pool.query(`CREATE DATABASE "${database}"${template ? ` TEMPLATE "${template}"` : ""}`);
  created.push(database);
  writeFileSync(`test-results/db-runs/${database}.json`, JSON.stringify({ name: database, createdAt: new Date().toISOString(), dropped: false }));
}

function databaseUrl(database: string) {
  const url = new URL(source);
  url.pathname = `/${database}`;
  return url.toString();
}

/** `--workers auto|數字`：同時執行的 worker 數，每個 worker 一個資料庫；沒寫就是 1。auto 用一半的執行緒，最多 8。 */
function readArguments() {
  const separator = process.argv.indexOf("--");
  const options = process.argv.slice(2, separator < 0 ? 2 : separator);
  const args = process.argv.slice(separator < 0 ? 2 : separator + 1);
  if (options.length === 0) return { workers: 1, args };
  const value = options[1] === "auto" ? Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2))) : Number(options[1]);
  if (options[0] !== "--workers" || options.length !== 2 || !Number.isInteger(value) || value < 1 || value > 16) throw new Error("Usage: with-test-database.ts [--workers auto|1-16] -- <command>");
  return { workers: value, args };
}

async function main() {
try {
  const { workers, args } = readArguments();
  mkdirSync("test-results/db-runs", { recursive: true });
  await createDatabase(name);
  const env: NodeJS.ProcessEnv = { ...process.env, TEST_DATABASE_URL: databaseUrl(name), LEDGER_TEST_ALLOW_RESET: "1", LEDGER_TEST_DIST_DIR: distDir };
  console.log("Created an isolated verification database.");
  await run(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], env);
  if (workers > 1) {
    // 遷移只跑一次，其餘的直接複製。
    const copies = Array.from({ length: workers - 1 }, newName);
    for (const copy of copies) await createDatabase(copy, name);
    env.LEDGER_TEST_WORKER_URLS = JSON.stringify([name, ...copies].map(databaseUrl));
  }
  if (!args.length || args.some((arg) => /[\0\r\n]/.test(arg))) throw new Error("Pass one verification command after --");
  await run(args[0]!, args.slice(1), env);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Verification failed");
  process.exitCode = 1;
} finally {
  cleanupBuildArtifacts();
  await Promise.all(created.map(async (database) => {
    await pool.query(`DROP DATABASE "${database}" WITH (FORCE)`);
    writeFileSync(`test-results/db-runs/${database}.json`, JSON.stringify({ name: database, dropped: true }));
  }));
  if (created.length) console.log(`Removed only this run's isolated verification databases (${created.length}).`);
  await pool.end();
}
}
void main().catch(() => { console.error("Could not clean up the isolated verification database."); process.exitCode = 1; });
