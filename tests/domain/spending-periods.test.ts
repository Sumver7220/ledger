import { describe, expect, it } from "vitest";
import { addMonths } from "../../src/shared/domain/month";
import { daysInMonth, spendingPeriods, spendingQueryPeriods } from "../../src/features/reports/domain/spending-periods";
import { taipeiDate } from "../../src/shared/domain/taipei-date";

describe("spendingPeriods", () => {
  it("已過完的月份比上月整月", () => {
    expect(spendingPeriods("2026-10", "2026-11-15")).toEqual({
      month: "2026-10", asOf: "2026-11-15", monthState: "past",
      monthPeriod: { from: "2026-10-01", to: "2026-10-31" },
      comparison: { basis: "full_month", current: { from: "2026-10-01", to: "2026-10-31" }, previous: { month: "2026-09", from: "2026-09-01", to: "2026-09-30" } },
    });
  });

  it.each([
    ["2026-11-15", "2026-11-01", "2026-11-15", "2026-10", "2026-10-01", "2026-10-15"],
    ["2026-03-31", "2026-03-01", "2026-03-31", "2026-02", "2026-02-01", "2026-02-28"],
    ["2028-03-31", "2028-03-01", "2028-03-31", "2028-02", "2028-02-01", "2028-02-29"],
    ["2027-01-15", "2027-01-01", "2027-01-15", "2026-12", "2026-12-01", "2026-12-15"],
    ["2026-05-31", "2026-05-01", "2026-05-31", "2026-04", "2026-04-01", "2026-04-30"],
    ["2026-11-30", "2026-11-01", "2026-11-30", "2026-10", "2026-10-01", "2026-10-30"],
    ["2026-12-01", "2026-12-01", "2026-12-01", "2026-11", "2026-11-01", "2026-11-01"],
  ])("本月 %s：本期 %s–%s，上期 %s 的 %s–%s", (asOf, from, to, previousMonth, previousFrom, previousTo) => {
    const periods = spendingPeriods(asOf.slice(0, 7), asOf);
    expect(periods.monthState).toBe("current");
    expect(periods.monthPeriod.to).toBe(`${asOf.slice(0, 7)}-${String(daysInMonth(asOf.slice(0, 7))).padStart(2, "0")}`);
    expect(periods.comparison).toEqual({ basis: "month_to_date", current: { from, to }, previous: { month: previousMonth, from: previousFrom, to: previousTo } });
  });

  it("未來月份沒有比較", () => {
    const periods = spendingPeriods("2026-12", "2026-11-15");
    expect(periods.monthState).toBe("future");
    expect(periods.monthPeriod).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periods.comparison).toBeNull();
    expect(spendingQueryPeriods(periods)).toEqual([{ from: "2026-12-01", to: "2026-12-31" }]);
  });

  it("本月的查詢期間是整月加上期同期（不讀上月 16 日之後）", () => {
    expect(spendingQueryPeriods(spendingPeriods("2026-11", "2026-11-15"))).toEqual([
      { from: "2026-11-01", to: "2026-11-30" },
      { from: "2026-10-01", to: "2026-10-15" },
    ]);
  });

  it("拒絕不合法的月份與日期", () => {
    expect(() => spendingPeriods("2026-13", "2026-11-15")).toThrow();
    expect(() => spendingPeriods("2026-1", "2026-11-15")).toThrow();
    expect(() => spendingPeriods("2026-11", "2026-11-5")).toThrow();
  });
});

describe("taipeiDate", () => {
  it("台北 11/30 23:59 仍是 11/30，12/1 00:00 已是 12/1（UTC 仍是 11/30）", () => {
    expect(taipeiDate(new Date("2026-11-30T23:59:00+08:00"))).toBe("2026-11-30");
    expect(taipeiDate(new Date("2026-12-01T00:00:00+08:00"))).toBe("2026-12-01");
    expect(new Date("2026-12-01T00:00:00+08:00").toISOString().slice(0, 10)).toBe("2026-11-30");
  });
});

describe("addMonths／daysInMonth", () => {
  it("跨年與閏年", () => {
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2100-02")).toBe(28);
  });
});
