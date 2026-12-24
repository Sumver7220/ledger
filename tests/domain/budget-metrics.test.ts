import { describe, expect, it } from "vitest";
import { budgetLine, categoryBudgetsExceedTotal, summarizeBudgetUsage } from "../../src/features/budgets/domain/budget-metrics";

describe("budgetLine", () => {
  it("總支出預算 3,000、已使用 1,500", () => {
    expect(budgetLine(3000, 1500, 0)).toEqual({
      budgetAmount: 3000,
      used: 1500,
      refunds: 0,
      usageRatio: 50,
      progressPercent: 50,
      overspentAmount: 0,
      remaining: 1500,
      netNegative: false,
    });
  });

  it("超支時比例可超過 100，進度條封頂 100", () => {
    const line = budgetLine(3000, 3500, 0);
    expect(line.usageRatio).toBe(116.7);
    expect(line.progressPercent).toBe(100);
    expect(line.overspentAmount).toBe(500);
    expect(line.remaining).toBe(-500);
  });

  it("未設定預算不顯示為預算 0 元或超支，比例、寬度、超支皆為 null（dsl.md）", () => {
    expect(budgetLine(null, 500, 0)).toEqual({
      budgetAmount: null,
      used: 500,
      refunds: 0,
      usageRatio: null,
      progressPercent: null,
      overspentAmount: null,
      remaining: null,
      netNegative: false,
    });
  });

  it("退款超過消費時已使用可為負，進度條不低於 0", () => {
    const line = budgetLine(1000, -200, 300);
    expect(line.usageRatio).toBe(-20);
    expect(line.progressPercent).toBe(0);
    expect(line.overspentAmount).toBe(0);
    expect(line.remaining).toBe(1200);
    expect(line.netNegative).toBe(true);
  });

  describe("預算 0 代表本月不花", () => {
    it("有支出 590 就全額超支，進度條滿格，沒有使用比例", () => {
      expect(budgetLine(0, 590, 0)).toEqual({
        budgetAmount: 0,
        used: 590,
        refunds: 0,
        usageRatio: null,
        progressPercent: 100,
        overspentAmount: 590,
        remaining: -590,
        netNegative: false,
      });
    });

    it("沒有支出時剩餘 0，進度條 0", () => {
      const line = budgetLine(0, 0, 0);
      expect(line.usageRatio).toBeNull();
      expect(line.progressPercent).toBe(0);
      expect(line.overspentAmount).toBe(0);
      expect(line.remaining).toBe(0);
    });

    it("退款大於消費時不算超支，剩餘為退款超出的金額", () => {
      const line = budgetLine(0, -200, 300);
      expect(line.usageRatio).toBeNull();
      expect(line.progressPercent).toBe(0);
      expect(line.overspentAmount).toBe(0);
      expect(line.remaining).toBe(200);
      expect(line.netNegative).toBe(true);
    });
  });
});

describe("summarizeBudgetUsage", () => {
  const expense = (amount: number, categoryId: string | null = "food") => ({ kind: "expense", amount, categoryId });

  it("收入不計入支出，支出依分類加總", () => {
    const usage = summarizeBudgetUsage(
      [expense(120), expense(250), expense(80, "traffic"), { kind: "income", amount: 30_000, categoryId: "salary" }],
      [],
    );
    expect(usage.grossExpense).toBe(450);
    expect(usage.actualIncome).toBe(30_000);
    expect(usage.usedByCategory.get("food")).toBe(370);
    expect(usage.usedByCategory.get("traffic")).toBe(80);
    expect(usage.usedByCategory.has("salary")).toBe(false);
  });

  it("沒有分類的支出計入總額，但不計入任何分類", () => {
    const usage = summarizeBudgetUsage([expense(100, null)], []);
    expect(usage.grossExpense).toBe(100);
    expect(usage.usedByCategory.size).toBe(0);
  });

  it("退款只認列自己負擔的部分，不是整筆退款金額", () => {
    const usage = summarizeBudgetUsage([], [
      { selfAmount: 100, transaction: { kind: "split_payment", categoryId: "food" } },
      { selfAmount: 50, transaction: { kind: "expense", categoryId: "food" } },
    ]);
    expect(usage.totalRefunds).toBe(150);
    expect(usage.refundsByCategory.get("food")).toBe(150);
  });

  it("其他類型交易的退款不計入預算", () => {
    const usage = summarizeBudgetUsage([], [{ selfAmount: 100, transaction: { kind: "paid_by_other", categoryId: "food" } }]);
    expect(usage.totalRefunds).toBe(0);
    expect(usage.refundsByCategory.size).toBe(0);
  });
});

describe("categoryBudgetsExceedTotal", () => {
  it("分類預算合計超過總預算", () => {
    expect(categoryBudgetsExceedTotal(3001, 3000)).toBe(true);
  });

  it("剛好相等不算超過", () => {
    expect(categoryBudgetsExceedTotal(3000, 3000)).toBe(false);
  });

  it("未設定總預算時不比較", () => {
    expect(categoryBudgetsExceedTotal(3001, null)).toBe(false);
    expect(categoryBudgetsExceedTotal(3001, undefined)).toBe(false);
  });
});
