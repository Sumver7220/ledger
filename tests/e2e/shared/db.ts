import pg from "pg";
import { resolveDatabaseUrl } from "../../../src/server/db/database-url";

// 前後端 BDD 共用的測試資料庫連線；只連 TEST_DATABASE_URL（LEDGER_TEST=1 由 cucumber.mjs／playwright.config.ts 設定）。
if (process.env.LEDGER_TEST !== "1") throw new Error("BDD 必須在 LEDGER_TEST=1 下執行。");

export const db = new pg.Pool({ connectionString: resolveDatabaseUrl() });

// pg 預設把 date 轉成本地時區的 Date；帳務日期一律以 YYYY-MM-DD 字串比對。
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export async function query<T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
  const result = await db.query<T>(sql, params);
  return result.rows;
}

// 清空 public schema 內除 migration 紀錄外的全部資料表（含 Better Auth 表）。
export async function truncateAll(): Promise<void> {
  if (process.env.LEDGER_TEST_ALLOW_RESET !== "1" || !/^\/ledger_verify_[a-f0-9]{32}$/.test(new URL(resolveDatabaseUrl()).pathname)) {
    throw new Error("BDD reset requires the isolated database runner; use npm run test:backend or npm run test:frontend.");
  }
  const tables = await query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
  );
  if (tables.length === 0) return;
  // 前一個情境的請求可能還在跑，TRUNCATE 會和它互相等鎖；被選為死鎖犧牲者時重試即可。
  for (let attempt = 1; ; attempt += 1) {
    try {
      await db.query(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== "40P01" || attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}
