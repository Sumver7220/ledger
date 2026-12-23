import { describe, expect, it } from "vitest";
import { ledgerTotals } from "../../src/features/reports/domain/ledger-totals";

describe("ledgerTotals", () => {
  it("十月支出 250、收入 30,000", () => {
    expect(ledgerTotals({ income: 30_000, grossExpense: 250, refunds: 0 })).toEqual({
      grossExpense: 250,
      refunds: 0,
      expense: 250,
      income: 30_000,
      net: 29_750,
      refundExceedsExpense: false,
    });
  });

  it("十一月消費 100、退款 300：淨額 -200 並標示", () => {
    const totals = ledgerTotals({ income: 0, grossExpense: 100, refunds: 300 });
    expect(totals.expense).toBe(-200);
    expect(totals.net).toBe(200);
    expect(totals.refundExceedsExpense).toBe(true);
  });

  it("退款剛好等於消費時不算超過", () => {
    const totals = ledgerTotals({ income: 0, grossExpense: 300, refunds: 300 });
    expect(totals.expense).toBe(0);
    expect(totals.refundExceedsExpense).toBe(false);
  });
});
