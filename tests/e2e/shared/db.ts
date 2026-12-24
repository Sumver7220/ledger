import pg from "pg";
import { resolveDatabaseUrl } from "../../../src/shared/server/db/database-url";

// 前後端 BDD 共用的測試資料庫連線；只連 TEST_DATABASE_URL（LEDGER_TEST=1 由 cucumber.mjs／playwright.config.ts 設定）。
if (process.env.LEDGER_TEST !== "1") throw new Error("BDD 必須在 LEDGER_TEST=1 下執行。");

export const db = new pg.Pool({ connectionString: resolveDatabaseUrl() });

// pg 預設把 date 轉成本地時區的 Date；帳務日期一律以 YYYY-MM-DD 字串比對。
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export async function query<T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  const result = await db.query<T>(sql, params);
  return result.rows;
}

let resetStatement: string | undefined;

// 先鎖住全部資料表再刪：前一個情境的畫面可能還有請求在寫入，要等它寫完才刪得乾淨（TRUNCATE 本來就會這樣等）。
// 兩個陳述式放在同一次查詢，就在同一個交易裡；刪除寫成一個陳述式，外鍵到最後才檢查，不必排先後。
// TRUNCATE 要重建每張表的檔案，約 130 ms；測試資料很少，逐列刪除快得多。
async function buildResetStatement(): Promise<string> {
  const tables = await query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`,
  );
  if (tables.length === 0) return "SELECT 1";
  const names = tables.map((t) => `"${t.tablename}"`);
  return `LOCK TABLE ${names.join(", ")} IN ACCESS EXCLUSIVE MODE; WITH ${names.map((name, index) => `d${index} AS (DELETE FROM ${name})`).join(", ")} SELECT 1`;
}

// 清空 public schema 內除 migration 紀錄外的全部資料表（含 Better Auth 表）。
export async function resetDatabase(): Promise<void> {
  if (process.env.LEDGER_TEST_ALLOW_RESET !== "1" || !/^\/ledger_verify_[a-f0-9]{32}$/.test(new URL(resolveDatabaseUrl()).pathname)) {
    throw new Error("BDD reset requires the isolated database runner; use npm run test:backend or npm run test:frontend.");
  }
  resetStatement ??= await buildResetStatement();
  // 前一個情境的請求可能還在跑，清空會和它互相等鎖；被選為死鎖犧牲者時重試即可。
  for (let attempt = 1; ; attempt += 1) {
    try {
      await db.query(resetStatement);
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== "40P01" || attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}
