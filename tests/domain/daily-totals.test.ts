import { describe, expect, it } from "vitest";
import { dailyTotals } from "../../src/features/reports/domain/daily-totals";

describe("dailyTotals", () => {
  it("同一天多筆支出與收入加總在同一天", () => {
    expect(dailyTotals([
      { date: "2026-11-05", kind: "expense", amount: 320 },
      { date: "2026-11-05", kind: "expense", amount: 80 },
      { date: "2026-11-05", kind: "income", amount: 45_000 },
    ], [])).toEqual([{ date: "2026-11-05", expense: 400, income: 45_000 }]);
  });

  it("退款抵減退款日期當天的支出，退款多於消費時為負數", () => {
    expect(dailyTotals([
      { date: "2026-11-03", kind: "expense", amount: 300 },
    ], [
      { date: "2026-11-03", selfAmount: 100 },
      { date: "2026-11-04", selfAmount: 50 },
    ])).toEqual([
      { date: "2026-11-03", expense: 200, income: 0 },
      { date: "2026-11-04", expense: -50, income: 0 },
    ]);
  });

  it("只有收入的日子支出為 0", () => {
    expect(dailyTotals([{ date: "2026-11-25", kind: "income", amount: 30_000 }], []))
      .toEqual([{ date: "2026-11-25", expense: 0, income: 30_000 }]);
  });

  it("依日期遞增，且不列出支出與收入都為 0 的日子", () => {
    expect(dailyTotals([
      { date: "2026-11-09", kind: "expense", amount: 100 },
      { date: "2026-11-02", kind: "expense", amount: 60 },
    ], [
      { date: "2026-11-09", selfAmount: 100 },
    ])).toEqual([{ date: "2026-11-02", expense: 60, income: 0 }]);
  });
});
