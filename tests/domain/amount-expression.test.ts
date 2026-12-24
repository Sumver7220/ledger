import { describe, expect, it } from "vitest";
import { pressAmountKey, type AmountKey } from "@/features/transactions/domain/amount-expression";
import { entryTitle, suggestedEntryTitle } from "@/features/transactions/domain/entry-title";
import { amountDisplay, checkEntryAmount } from "@/features/transactions/ui/entry-amount";

const value = (raw: string) => { const check = checkEntryAmount(raw); return check.ok ? check.value : check.message; };
const press = (keys: string, start = "") => [...keys].reduce((text, key) => pressAmountKey(text, key as AmountKey), start);

describe("記帳金額的算式", () => {
  it.each([["120+45", 165], ["12+3×4", 24], ["12+3*4", 24], ["100-30-20", 50], ["2×3+4×5", 26], ["100/4", 25], ["１２０＋４５", 165], ["1,200 + 80", 1280]])("[TX-F47] %s 記 %i", (raw, expected) => {
    expect(value(raw)).toBe(expected);
  });
  it.each([["100÷3", 33], ["100÷3×3", 100], ["7÷2", 4], ["5÷2+5÷2", 5], ["1÷3+1÷3+1÷3", 1]])("[TX-F48] %s 最後才四捨五入，記 %i", (raw, expected) => {
    expect(value(raw)).toBe(expected);
  });
  it("[TX-F48] 除不盡時標出是約略值", () => {
    expect(amountDisplay("100÷3")).toEqual({ total: "$33", expression: "100 ÷ 3 ≈", problem: null });
    expect(amountDisplay("120+45").expression).toBe("120 + 45");
  });
  it.each([["80+", 80], ["80+20×", 100], ["80÷", 80]])("[TX-F49] %s 忽略最後的運算符號，記 %i", (raw, expected) => {
    expect(value(raw)).toBe(expected);
  });
  it.each([["5÷0", "不能除以 0"], ["3-8", "金額不可為負數"], ["5-5", "金額需為大於 0 的整數元"], ["1÷3", "金額需為大於 0 的整數元"], ["1.5×2", "金額需為大於 0 的整數元"], ["2000000000+1", "金額不可超過 $2,000,000,000"], ["1++2", "請輸入數字金額"]])("[TX-F50] %s 顯示「%s」", (raw, message) => {
    expect(value(raw)).toBe(message);
  });
  it.each([["", "請輸入金額"], ["0", "金額需為大於 0 的整數元"], ["-5", "金額不可為負數"], ["85.5", "金額需為大於 0 的整數元"], ["abc", "請輸入數字金額"], ["007", 7]])("[TX-F46] 直接打 %j 照原本的金額規則", (raw, expected) => {
    expect(value(raw)).toBe(expected);
  });
  it("[TX-F46] 不合法的原文照樣顯示", () => {
    expect(amountDisplay("85.5").total).toBe("85.5");
    expect(amountDisplay("-5").total).toBe("-5");
    expect(amountDisplay("").total).toBe("$0");
  });
});

describe("數字鍵盤", () => {
  it("[TX-F47] 連按運算符號時換成最後一個，開頭不能是運算符號", () => {
    expect(press("+120+×45")).toBe("120×45");
  });
  it("[TX-F47] 開頭的 0 會被換掉，每個數字最多 10 位", () => {
    expect(press("05+007")).toBe("5+7");
    expect(press("123456789012")).toBe("1234567890");
  });
  it("[TX-F47] 可以刪一格或全部清除", () => {
    expect(pressAmountKey("120+", "backspace")).toBe("120");
    expect(pressAmountKey("120+45", "clear")).toBe("");
  });
  it("[TX-F51] 留著的金額按數字就重新輸入，按運算符號則接著算", () => {
    expect(pressAmountKey("165", "7", true)).toBe("7");
    expect(pressAmountKey("165", "+", true)).toBe("165+");
  });
});

describe("沒填項目時的名稱", () => {
  const base = { title: "", merchant: "", categoryName: "午餐", kind: "expense" as const };
  it("[TX-F52] 依序用商家、分類；收入沒分類時用「收入」", () => {
    expect(entryTitle(base)).toBe("午餐");
    expect(entryTitle({ ...base, merchant: " 全家 " })).toBe("全家");
    expect(entryTitle({ ...base, merchant: "全家", title: "飯糰" })).toBe("飯糰");
    expect(entryTitle({ ...base, title: "  " })).toBe("午餐");
    expect(suggestedEntryTitle({ merchant: "", categoryName: null, kind: "income" })).toBe("收入");
  });
});
