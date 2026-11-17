import { Prisma } from "@/generated/prisma/client";

// N01 精確條件（商家／項目／未填商家／只含直接記在大類）與名稱正規化。
// 正規化只在 SQL 定義一次：lower(btrim(欄位, 六種前後空白))。紀錄查詢的排序鍵、ID 預查與之後的月聚合分組
// 都呼叫這裡的建構器，不在 JS 另寫一份 trim／lower 做比對。

// 前後可去除的字元：空格、Tab、CR、LF、全形空格 U+3000、不換行空格 U+00A0；內部空白保留。
export const NAME_TRIM_CHARS = String.fromCharCode(0x20, 0x09, 0x0d, 0x0a, 0x3000, 0xa0);

// 可正規化的欄位白名單；欄位名稱不接受外部輸入。
const NAME_COLUMNS = {
  merchant: Prisma.raw("t.merchant"),
  title: Prisma.raw("t.title"),
} as const;
export type NameColumn = keyof typeof NAME_COLUMNS;

/** 交易欄位（別名 t）的正規化 SQL：NULL 保持 NULL。 */
export function normalizedColumn(column: NameColumn): Prisma.Sql {
  return Prisma.sql`lower(btrim(${NAME_COLUMNS[column]}, ${NAME_TRIM_CHARS}))`;
}

/** 交易欄位（別名 t）的顯示寫法：只去除同一組前後空白，保留大小寫與內部空白；不改寫儲存值。 */
export function trimmedColumn(column: NameColumn): Prisma.Sql {
  return Prisma.sql`btrim(${NAME_COLUMNS[column]}, ${NAME_TRIM_CHARS})`;
}

/** 查詢值的正規化 SQL（參數綁定），與 normalizedColumn 使用同一個運算式。 */
export function normalizedValue(value: string): Prisma.Sql {
  return Prisma.sql`lower(btrim(${value}::text, ${NAME_TRIM_CHARS}))`;
}

export interface ExactFilters {
  categoryScope: "direct" | null;
  merchant: string | null;
  noMerchant: boolean;
  title: string | null;
}

const EXACT_PARAMS = ["categoryScope", "merchant", "noMerchant", "title"] as const;
const NAME_MAX_LENGTH = 120;

// 只用於「去除前後空白後是否為空」的格式驗證；比對一律走 SQL。字元集合與 SQL 共用同一個常數。
const edgeTrim = new RegExp(`^[${NAME_TRIM_CHARS}]+|[${NAME_TRIM_CHARS}]+$`, "gu");
const isBlankName = (value: string) => value.replace(edgeTrim, "") === "";

/**
 * 解析 N01 精確條件；格式不正確或互相衝突時回傳 null（呼叫端回 422 FILTER_INVALID）。
 * 同一參數重複、categoryScope 不是 direct 或沒有 categoryId、merchant 與 noMerchant 並用、
 * noMerchant 不是 1、merchant／title 為空、超過 120 字或去除前後空白後為空，都不合法。
 */
export function parseExactFilters(params: URLSearchParams): ExactFilters | null {
  for (const name of EXACT_PARAMS) if (params.getAll(name).length > 1) return null;
  const categoryScope = params.get("categoryScope");
  const merchant = params.get("merchant");
  const noMerchant = params.get("noMerchant");
  const title = params.get("title");
  if (categoryScope !== null && (categoryScope !== "direct" || !params.get("categoryId"))) return null;
  if (noMerchant !== null && noMerchant !== "1") return null;
  if (merchant !== null && noMerchant !== null) return null;
  for (const value of [merchant, title]) {
    if (value !== null && (value.length === 0 || value.length > NAME_MAX_LENGTH || isBlankName(value))) return null;
  }
  return { categoryScope: categoryScope === "direct" ? "direct" : null, merchant, noMerchant: noMerchant === "1", title };
}

/** 是否有需要以 SQL 正規化比對的名稱條件（商家、項目、未填商家）。 */
export function hasNameFilters(filters: ExactFilters): boolean {
  return filters.merchant !== null || filters.noMerchant || filters.title !== null;
}

/** 是否有任何精確條件；往來不受這些條件影響，有條件時直接排除往來。 */
export function hasExactFilters(filters: ExactFilters): boolean {
  return filters.categoryScope !== null || hasNameFilters(filters);
}

/** 名稱條件的 SQL predicate（交易別名 t），多個條件以 AND 組合；沒有名稱條件時回傳空陣列。 */
export function nameFilterPredicates(filters: ExactFilters): Prisma.Sql[] {
  const predicates: Prisma.Sql[] = [];
  if (filters.merchant !== null) predicates.push(Prisma.sql`${normalizedColumn("merchant")} = ${normalizedValue(filters.merchant)}`);
  if (filters.noMerchant) predicates.push(Prisma.sql`(${normalizedColumn("merchant")} IS NULL OR ${normalizedColumn("merchant")} = '')`);
  if (filters.title !== null) predicates.push(Prisma.sql`${normalizedColumn("title")} = ${normalizedValue(filters.title)}`);
  return predicates;
}

/**
 * 在呼叫端的交易（同一個 RepeatableRead 快照）內查出本帳本符合名稱條件的交易識別。
 * 不限日期：退款的原消費可能在查詢期間之外。結果為空陣列時呼叫端必須回傳零筆，不能省略條件。
 */
export async function matchingTransactionIds(client: Prisma.TransactionClient, ledgerId: string, filters: ExactFilters): Promise<string[]> {
  const predicates = nameFilterPredicates(filters);
  const rows = await client.$queryRaw<Array<{ id: string }>>(
    Prisma.sql`SELECT t.transaction_id AS id FROM transactions t WHERE t.ledger_id = ${ledgerId}::uuid AND ${Prisma.join(predicates, " AND ")}`,
  );
  return rows.map((row) => row.id);
}
