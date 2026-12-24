import { describe, expect, it } from "vitest";
import { debtBalance } from "../../src/features/debts/domain/debt-balance";

describe("debtBalance", () => {
  it("沒有結清與沖抵時，剩餘等於原金額", () => {
    expect(debtBalance(1000, [], [])).toEqual({ settledAmount: 0, refundOffsetAmount: 0, remainingAmount: 1000 });
  });

  it("剩餘扣除多次部分結清與退款沖抵", () => {
    expect(debtBalance(1000, [{ amount: 250 }, { amount: 100 }], [{ offsetAmount: 50 }])).toEqual({
      settledAmount: 350,
      refundOffsetAmount: 50,
      remainingAmount: 600,
    });
  });

  it("剛好還清時剩餘為 0", () => {
    expect(debtBalance(300, [{ amount: 300 }], []).remainingAmount).toBe(0);
  });

  it("結清與沖抵超過原金額時，剩餘不為負", () => {
    expect(debtBalance(300, [{ amount: 250 }], [{ offsetAmount: 100 }]).remainingAmount).toBe(0);
  });
});
