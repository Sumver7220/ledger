import { isDeepStrictEqual } from "node:util";
import { query } from "../../shared/db";
import type { UiSnapshot } from "./world";

// 嚴格度（前端 dsl.md 共通約定）：畫面斷言之後，凡涉及帳務數字或狀態，
// 再以 world.api（/api/v1）或下列測試資料庫查詢確認後端權威狀態一致。

export { query as dbQuery };

/** 回傳兩份快照內容不同的表名；空陣列代表逐表相同。 */
export function changedTables(before: UiSnapshot, after: UiSnapshot): string[] {
  const tables = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...tables].filter((table) => !isDeepStrictEqual(before[table], after[table]));
}
