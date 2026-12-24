import { checkAmount, type AmountCheck } from "@/shared/ui/amount-text";
import { expressionText, readAmount } from "../domain/amount-expression";

/** 記帳表單的金額：直接打數字時照原本的金額規則，打算式時檢查算出來的結果（TX-F50）。 */
export function checkEntryAmount(raw: unknown): AmountCheck {
  const reading = readAmount(String(raw ?? ""));
  if (reading.kind === "divide-by-zero") return { ok: false, message: "不能除以 0" };
  if (reading.kind === "invalid") return { ok: false, message: "請輸入數字金額" };
  if (reading.kind === "decimal") return { ok: false, message: "金額需為大於 0 的整數元" };
  return checkAmount(reading.kind === "math" ? reading.value : reading.text);
}

const dollars = (value: number) => `${value < 0 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US")}`;

/** 畫面上的大字、算式，以及打到一半就能確定的錯誤。 */
export function amountDisplay(raw: string): { total: string; expression: string; problem: string | null } {
  const reading = readAmount(raw);
  const expression = expressionText(raw);
  if (reading.kind === "math") {
    return { total: dollars(reading.value), expression: reading.exact ? expression : `${expression} ≈`, problem: reading.value < 0 ? "金額不可為負數" : null };
  }
  if (reading.kind === "divide-by-zero") return { total: "—", expression, problem: "不能除以 0" };
  // 不是整數的內容照原樣顯示，不替使用者改值（TX-F46）。
  if (reading.kind !== "plain") return { total: raw, expression: "", problem: null };
  if (!reading.text) return { total: "$0", expression: "", problem: null };
  return { total: /^\d+$/.test(reading.text) ? dollars(Number(reading.text)) : raw, expression, problem: null };
}
