import { describe, expect, it } from "vitest";
import { money, ntd, plusMoney, recordTitle, signedMoney } from "../../src/shared/ui/format";

// 前端共通約定「金額顯示」（2026-12-13）。
describe("money", () => {
  it.each([
    [0, "$0"],
    [85, "$85"],
    [1200, "$1,200"],
    [-300, "$300"],
  ])("money(%j) = %j", (value, text) => expect(money(value)).toBe(text));

  it("puts the minus sign before $", () => {
    expect(signedMoney(-300)).toBe("−$300");
    expect(signedMoney(300)).toBe("$300");
  });

  it("marks positive values with +", () => {
    expect(plusMoney(29320)).toBe("+$29,320");
    expect(plusMoney(-1000)).toBe("−$1,000");
    expect(plusMoney(0)).toBe("$0");
  });

  it("keeps NT$ for the trip page", () => {
    expect(ntd(1230)).toBe("NT$ 1,230");
  });
});

describe("recordTitle", () => {
  it("puts the merchant before the item", () => {
    expect(recordTitle("訂閱", "Netflix")).toBe("Netflix・訂閱");
  });

  it.each([[null], [undefined], [""], ["  "]])("shows only the item without a merchant (%j)", (merchant) => {
    expect(recordTitle("午餐", merchant)).toBe("午餐");
  });

  it("writes the name once when item and merchant match", () => {
    expect(recordTitle("全家", "全家")).toBe("全家");
    expect(recordTitle("Netflix", " netflix ")).toBe("Netflix");
  });
});
