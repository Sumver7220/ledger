import { describe, expect, it } from "vitest";
import {
  adjustedLastPeriodAmount,
  distributeInstallmentAmount,
  isCarriedOverPeriod,
} from "../../src/features/plans/domain/installment-financials";

describe("distributeInstallmentAmount", () => {
  it("均分尾差放在最後一期：10,000 分 3 期", () => {
    expect(distributeInstallmentAmount(10_000, 3)).toEqual([3333, 3333, 3334]);
  });

  it("整除時各期相同", () => {
    expect(distributeInstallmentAmount(12_000, 12)).toEqual(Array(12).fill(1000));
  });

  it.each([
    [1, 1],
    [7, 3],
    [99_999, 7],
    [2_000_000_000, 360],
  ])("各期合計等於總金額且皆為整數：%i 分 %i 期", (total, periods) => {
    const amounts = distributeInstallmentAmount(total, periods);
    expect(amounts).toHaveLength(periods);
    expect(amounts.reduce((sum, amount) => sum + amount, 0)).toBe(total);
    expect(amounts.every(Number.isSafeInteger)).toBe(true);
  });
});

describe("isCarriedOverPeriod", () => {
  it("已處理期數內且不補建：標記為已處理，不產生交易", () => {
    expect(isCarriedOverPeriod(4, 4, false)).toBe(true);
  });

  it("超過已處理期數：仍是待處理", () => {
    expect(isCarriedOverPeriod(5, 4, false)).toBe(false);
  });

  it("選擇補建：不視為結轉", () => {
    expect(isCarriedOverPeriod(1, 4, true)).toBe(false);
  });
});

describe("adjustedLastPeriodAmount", () => {
  it("本期金額的差額由最後一期吸收，總額不變", () => {
    expect(adjustedLastPeriodAmount(3334, 3333, 3000)).toBe(3667);
    expect(3333 + 3334).toBe(3000 + adjustedLastPeriodAmount(3334, 3333, 3000));
  });
});
