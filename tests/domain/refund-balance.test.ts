import { describe, expect, it } from "vitest";
import { refundMonth, refundableTotal, remainingRefundable } from "../../src/features/transactions/domain/refund-balance";

describe("refundableTotal", () => {
  it("一般支出以交易金額為上限", () => {
    expect(refundableTotal("expense", 1000, null)).toBe(1000);
  });

  it("代墊付款以付款合計為上限，不是自己分攤的金額", () => {
    expect(refundableTotal("split_payment", 300, 900)).toBe(900);
  });

  it("他人代付不可退款", () => {
    expect(refundableTotal("paid_by_other", 200, null)).toBe(0);
  });
});

describe("remainingRefundable", () => {
  it("外套 1,000 已退 300，還可退 700", () => {
    expect(remainingRefundable(1000, [{ id: "a", amount: 300 }])).toBe(700);
  });

  it("修改退款時不計入正在修改的那一筆", () => {
    const refunds = [{ id: "a", amount: 300 }, { id: "b", amount: 200 }];
    expect(remainingRefundable(1000, refunds, "b")).toBe(700);
  });

  it("沒有退款時等於上限", () => {
    expect(remainingRefundable(1000, [])).toBe(1000);
  });
});

describe("refundMonth", () => {
  it("依退款日期認列月份，月初與月底都落在當月", () => {
    expect(refundMonth(new Date("2026-11-01T00:00:00.000Z"))).toBe("2026-11");
    expect(refundMonth(new Date("2026-11-30T00:00:00.000Z"))).toBe("2026-11");
  });
});
