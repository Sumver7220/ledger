import { describe, expect, it } from "vitest";
import { MAX_AMOUNT } from "../../src/shared/domain/amount";
import { checkAmount, checkOptionalAmount, checkWholeNumber } from "../../src/shared/ui/amount-text";

// F01：金額驗證只回報錯誤或原值，不會把非法輸入換成另一個合法金額。
describe("checkAmount", () => {
  it.each([
    ["", "請輸入金額"],
    ["   ", "請輸入金額"],
    [null, "請輸入金額"],
    ["0", "金額需為大於 0 的整數元"],
    [0, "金額需為大於 0 的整數元"],
    ["-0", "金額不可為負數"],
    ["-5", "金額不可為負數"],
    [-5, "金額不可為負數"],
    ["1.5", "金額需為大於 0 的整數元"],
    [0.5, "金額需為大於 0 的整數元"],
    ["2000000001", "金額不可超過 $2,000,000,000"],
    ["99999999999999999999", "金額不可超過 $2,000,000,000"],
    ["abc", "請輸入數字金額"],
    ["-", "請輸入數字金額"],
    ["1e3", "請輸入數字金額"],
    [Number.NaN, "請輸入數字金額"],
  ])("rejects %j with a field message", (raw, message) => {
    expect(checkAmount(raw)).toEqual({ ok: false, message });
  });

  it.each([["1", 1], [1, 1], ["1234", 1234], [" 88 ", 88], ["007", 7], ["1.0", 1], [String(MAX_AMOUNT), MAX_AMOUNT]])("keeps legal %j as %d", (raw, value) => {
    expect(checkAmount(raw)).toEqual({ ok: true, value });
  });

  it("allows 0 only for fields whose rule is min 0", () => {
    expect(checkAmount("0", { min: 0 })).toEqual({ ok: true, value: 0 });
    expect(checkAmount("-1", { min: 0 })).toEqual({ ok: false, message: "金額不可為負數" });
    expect(checkAmount("", { min: 0 })).toEqual({ ok: false, message: "請輸入金額" });
  });
});

// 預算：0 合法、空白代表未設定；負數與小數顯示錯誤，不會被改成 5 或 1。
describe("checkOptionalAmount", () => {
  it.each([["", null], ["  ", null], [null, null], ["0", 0], ["1500", 1500]])("accepts %j as %j", (raw, value) => {
    expect(checkOptionalAmount(raw)).toEqual({ ok: true, value });
  });
  it.each([["-5", "金額不可為負數"], ["1.5", "金額需為 0 以上的整數元"], ["2000000001", "金額不可超過 $2,000,000,000"]])("rejects %j", (raw, message) => {
    expect(checkOptionalAmount(raw)).toEqual({ ok: false, message });
  });
});

// 扣款日、期數：超出範圍顯示錯誤，不夾到邊界。
describe("checkWholeNumber", () => {
  const day = { min: 1, max: 31, label: "扣款日" };
  it.each(["0", "32", "35", "-1", "1.5", "abc"])("rejects day %j without clamping", (raw) => {
    expect(checkWholeNumber(raw, day)).toEqual({ ok: false, message: "扣款日需為 1 到 31 的整數" });
  });
  it("asks for an empty value", () => {
    expect(checkWholeNumber("", day)).toEqual({ ok: false, message: "請輸入扣款日" });
  });
  it.each([["1", 1], ["31", 31], [15, 15]])("keeps day %j", (raw, value) => {
    expect(checkWholeNumber(raw, day)).toEqual({ ok: true, value });
  });
  it("allows 0 when the range starts at 0", () => {
    expect(checkWholeNumber("0", { min: 0, max: 360, label: "已付期數" })).toEqual({ ok: true, value: 0 });
    expect(checkWholeNumber("361", { min: 0, max: 360, label: "已付期數" })).toEqual({ ok: false, message: "已付期數需為 0 到 360 的整數" });
  });
});
