// 金額與整數欄位的前端驗證。只判斷使用者實際輸入的文字，不夾值、不四捨五入；
// 上限與 API schema（z.number().int().max(2_000_000_000)）一致，後端仍會再驗一次。
export const MAX_AMOUNT = 2_000_000_000;

export type AmountCheck = { ok: true; value: number } | { ok: false; message: string };
type Parsed = { kind: "empty" } | { kind: "invalid" } | { kind: "number"; value: number; negative: boolean };

function parse(raw: unknown): Parsed {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return { kind: "invalid" };
    return { kind: "number", value: raw, negative: raw < 0 || Object.is(raw, -0) };
  }
  const text = raw === null || raw === undefined ? "" : String(raw).trim();
  if (!text) return { kind: "empty" };
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(text)) return { kind: "invalid" };
  return { kind: "number", value: Number(text), negative: text.startsWith("-") };
}

/** min 依表單規則：一般交易金額至少 1；「自己分攤」等允許 0 的欄位傳 0。 */
export function checkAmount(raw: unknown, { min = 1 }: { min?: 0 | 1 } = {}): AmountCheck {
  const parsed = parse(raw);
  if (parsed.kind === "empty") return { ok: false, message: "請輸入金額" };
  if (parsed.kind === "invalid") return { ok: false, message: "請輸入數字金額" };
  if (parsed.negative) return { ok: false, message: "金額不可為負數" };
  const { value } = parsed;
  // 小數與低於下限沿用後端／捷徑及前端規格（記帳表單.feature）的同一句文案。
  const rangeMessage = min === 1 ? "金額需為大於 0 的整數元" : "金額需為 0 以上的整數元";
  if (!Number.isInteger(value)) return { ok: false, message: rangeMessage };
  if (value > MAX_AMOUNT) return { ok: false, message: `金額不可超過 NT$ ${MAX_AMOUNT.toLocaleString("en-US")}` };
  if (value < min) return { ok: false, message: rangeMessage };
  return { ok: true, value };
}

/** 選填金額（例如預算）：空白代表未設定，回傳 null；其餘依 min 0 驗證。 */
export function checkOptionalAmount(raw: unknown): { ok: true; value: number | null } | { ok: false; message: string } {
  return parse(raw).kind === "empty" ? { ok: true, value: null } : checkAmount(raw, { min: 0 });
}

/** 非金額的整數範圍，例如扣款日 1–31、期數 1–360。超出範圍時顯示錯誤，不夾到邊界。 */
export function checkWholeNumber(raw: unknown, { min, max, label }: { min: number; max: number; label: string }): AmountCheck {
  const parsed = parse(raw);
  if (parsed.kind === "empty") return { ok: false, message: `請輸入${label}` };
  const rangeMessage = `${label}需為 ${min} 到 ${max} 的整數`;
  if (parsed.kind === "invalid" || parsed.negative || !Number.isInteger(parsed.value) || parsed.value < min || parsed.value > max) return { ok: false, message: rangeMessage };
  return { ok: true, value: parsed.value };
}
