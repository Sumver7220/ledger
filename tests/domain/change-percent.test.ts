import { describe, expect, it } from "vitest";
import { changePercent, roundPercent } from "../../src/features/reports/domain/change-percent";

// N01 第 18.2 節 C1：單月去向與既有趨勢共用同一個百分比規則，避免同一完整月份在兩個模式顯示不同。
describe("roundPercent", () => {
  it("半值往正方向（Math.round），-0 輸出為 0", () => {
    expect([roundPercent(2.5), roundPercent(-2.5), roundPercent(0.5), roundPercent(-2.6)]).toEqual([3, -2, 1, -3]);
    expect(Object.is(roundPercent(-0.5), 0)).toBe(true);
  });
});

describe("changePercent", () => {
  it.each([
    [410, 400, 3],
    [390, 400, -2],
    [201, 200, 1],
    [199, 200, 0],
    [150, 100, 50],
  ])("本期 %i、上期 %i → %i", (current, previous, expected) => {
    expect(Object.is(changePercent(current, previous), expected)).toBe(true);
  });

  it("沿用既有 (本期−上期)÷上期×100 的浮點運算：29／40 為 -28（精確值 -27.5 會得 -27）", () => {
    expect(((29 - 40) / 40) * 100).not.toBe(-27.5);
    expect(changePercent(29, 40)).toBe(-28);
  });

  it("上期 ≤ 0 時不提供", () => {
    expect([changePercent(100, 0), changePercent(100, -400)]).toEqual([null, null]);
  });
});
