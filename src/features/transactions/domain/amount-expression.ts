// 記帳金額可以打算式（TX-F47～F51）。這裡只負責讀懂文字與計算；能不能記帳由 ui/entry-amount.ts 依金額規則判斷。

export const OPERATORS = ["÷", "×", "−", "+"] as const;
export type AmountKey = `${number}` | (typeof OPERATORS)[number] | "clear" | "backspace";

/** 金額欄位最多能放的字數，和鍵盤共用。 */
export const MAX_EXPRESSION_LENGTH = 40;
const MAX_DIGITS = 10;

export type AmountReading =
  /** 沒有運算符號：text 是整理過的原文，交給金額規則檢查。 */
  | { kind: "plain"; text: string }
  | { kind: "math"; value: number; exact: boolean }
  | { kind: "divide-by-zero" }
  /** 算式裡有小數；只收整數元。 */
  | { kind: "decimal" }
  | { kind: "invalid" };

const isOperator = (char: string | undefined) => (OPERATORS as readonly string[]).includes(char ?? "");

/** 全形數字、鍵盤上的 - * / 與千分位都轉成同一種寫法。 */
function normalize(raw: string) {
  return raw.normalize("NFKC").replace(/[\s,$]/g, "").replace(/-/g, "−").replace(/[*xX]/g, "×").replace(/\//g, "÷");
}

/** 畫面上的算式：運算符號前後留空格；沒有運算符號時為空字串。 */
export function expressionText(raw: string) {
  const text = normalize(raw);
  return /\d[÷×−+]/.test(text) ? text.replace(/[÷×−+]/g, " $& ").trim() : "";
}

/** 先乘除後加減。用分數計算，中間不進位，最後才四捨五入到整數元（TX-F48）。 */
export function readAmount(raw: string): AmountReading {
  let text = normalize(raw);
  // 結尾還沒打完的運算符號不算（TX-F49）。
  while (text.length > 1 && isOperator(text.at(-1))) text = text.slice(0, -1);
  if (!/\d.*[÷×−+]/.test(text)) return { kind: "plain", text: text.replace("−", "-") };
  if (/^[\d.]+([÷×−+][\d.]+)+$/.test(text) && text.includes(".")) return { kind: "decimal" };
  if (!/^\d+([÷×−+]\d+)+$/.test(text)) return { kind: "invalid" };

  const zero = BigInt(0);
  const one = BigInt(1);
  const tokens = text.match(/\d+|[÷×−+]/g)!;
  let sum = { top: zero, bottom: one };
  let term = { top: BigInt(tokens[0]!), bottom: one };
  const addTerm = () => { sum = { top: sum.top * term.bottom + term.top * sum.bottom, bottom: sum.bottom * term.bottom }; };
  for (let index = 1; index < tokens.length; index += 2) {
    const operator = tokens[index]!;
    const number = BigInt(tokens[index + 1]!);
    if (operator === "×") term = { ...term, top: term.top * number };
    else if (operator === "÷") {
      if (number === zero) return { kind: "divide-by-zero" };
      term = { ...term, bottom: term.bottom * number };
    } else {
      addTerm();
      term = { top: operator === "−" ? -number : number, bottom: one };
    }
  }
  addTerm();
  const negative = sum.top < zero;
  const top = negative ? -sum.top : sum.top;
  const two = BigInt(2);
  const rounded = Number((top * two + sum.bottom) / (sum.bottom * two));
  return { kind: "math", value: negative && rounded ? -rounded : rounded, exact: top % sum.bottom === zero };
}

/** 按一下數字鍵盤之後的金額文字。fresh 是「存並記下一筆」留下的金額：按數字就重新輸入，按運算符號則接著算（TX-F51）。 */
export function pressAmountKey(raw: string, key: AmountKey, fresh = false): string {
  const text = normalize(raw);
  if (key === "clear") return "";
  if (key === "backspace") return text.slice(0, -1);
  if (isOperator(key)) {
    if (!text) return "";
    if (isOperator(text.at(-1))) return text.slice(0, -1) + key;
    return text.length < MAX_EXPRESSION_LENGTH ? text + key : text;
  }
  if (fresh) return key;
  const digits = /\d*$/.exec(text)![0];
  if (digits === "0") return text.slice(0, -1) + key;
  return digits.length < MAX_DIGITS && text.length < MAX_EXPRESSION_LENGTH ? text + key : text;
}
