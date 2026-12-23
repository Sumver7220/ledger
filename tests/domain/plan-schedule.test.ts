import { describe, expect, it } from "vitest";
import { monthlySequence, monthNumber, monthSlots, normalizeDays } from "../../src/features/plans/domain/plan-schedule";

describe("每月扣款日", () => {
  it("由小到大、去掉重複", () => {
    expect(normalizeDays([20, 5, 20])).toEqual([5, 20]);
  });

  it("一個月多天依日期排序", () => {
    expect(monthSlots("2026-12", [5, 20]).map((slot) => slot.dueDate)).toEqual(["2026-12-05", "2026-12-20"]);
  });

  it("沒有的日子排到月底，撞在同一天只留一個", () => {
    expect(monthSlots("2027-02", [30, 31])).toEqual([{ dayIndex: 0, dueDate: "2027-02-28", movedToMonthEnd: true }]);
  });

  it("只選一天時期別就是第幾個月，和改版前相同", () => {
    expect(monthlySequence(monthNumber("2026-11", "2027-02"), 0, 1)).toBe(4);
  });

  it("多天時每個月連續編號", () => {
    expect([monthlySequence(1, 0, 2), monthlySequence(1, 1, 2), monthlySequence(2, 0, 2)]).toEqual([1, 2, 3]);
  });
});
