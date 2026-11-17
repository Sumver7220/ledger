// Gherkin 值的正規化（前後端 dsl.md 共通約定：金額、月份與日期）。

/** `3,000` → 3000；`-50` → -50。金額一律為整數元。 */
export function parseAmount(text: string | number): number {
  if (typeof text === "number") {
    if (Number.isSafeInteger(text)) return text;
    throw new Error(`金額格式不正確：${text}`);
  }
  const normalized = text.trim().replace(/,/g, "");
  if (!/^-?\d+$/.test(normalized)) throw new Error(`金額格式不正確：${text}`);
  return Number(normalized);
}

/** `2026 年 10 月` → `2026-10`。 */
export function parseMonth(text: string): string {
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(text.trim())) return text.trim();
  const match = /^(\d{4})\s*年\s*(\d{1,2})\s*月$/.exec(text.trim());
  if (!match) throw new Error(`月份格式不正確：${text}`);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error(`月份超出範圍：${text}`);
  return `${match[1]}-${String(month).padStart(2, "0")}`;
}

/** `2026-10-12` 原樣保留，只驗格式。 */
export function parseDate(text: string): string {
  const value = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`日期格式不正確：${text}`);
  return value;
}

/** DataTable 中的空白儲存格視為未指定。 */
export function blankToUndefined(text: string | undefined): string | undefined {
  const value = text?.trim();
  return value ? value : undefined;
}

/** `餐飲、交通` 或 `餐飲,交通` → [`餐飲`, `交通`]。 */
export function parseList(text: string): string[] {
  return text
    .split(/[、,，]/)
    .map((item) => item.trim().replace(/^"(.*)"$/, "$1"))
    .filter(Boolean);
}

/**
 * DSL 字串中的不可見字元寫法（N01）：`{U+3000}`、`{U+0009}` 等，以碼位寫出前後空白或控制字元。
 * 只用 ASCII 表示，避免 Gherkin 表格或編輯器把字元吃掉；不含此寫法的字串原樣回傳。
 */
export function decodeEscapes(text: string): string {
  return text.replace(/\{U\+([0-9A-Fa-f]{4,6})\}/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}
