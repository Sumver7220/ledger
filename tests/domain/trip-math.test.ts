import { describe, expect, it } from "vitest";
import { cashRateString, cashTwd, exchangeTotals, formatForeign, parseForeignCents, postingFor, tripShares, tripStatistics } from "../../src/features/trips/domain/trip-math";

describe("外幣金額", () => {
  it("接受整數與最多兩位小數", () => {
    expect(parseForeignCents("300")).toBe(30000);
    expect(parseForeignCents("12.5")).toBe(1250);
    expect(parseForeignCents("70.59")).toBe(7059);
  });

  it("拒絕 0、負數、三位小數與非數字", () => {
    for (const bad of ["0", "0.00", "-1", "1.234", "abc", "", "1."]) expect(parseForeignCents(bad)).toBeNull();
  });

  it("格式化時去掉多餘的零", () => {
    expect(formatForeign(100000)).toBe("1000");
    expect(formatForeign(1250)).toBe("12.5");
    expect(formatForeign(351459)).toBe("3514.59");
    expect(formatForeign(-370)).toBe("-3.7");
  });
});

describe("現金匯率", () => {
  const one = exchangeTotals([{ twdAmount: 10200, foreignAmountCents: 250000 }]);
  const two = exchangeTotals([{ twdAmount: 10200, foreignAmountCents: 250000 }, { twdAmount: 4000, foreignAmountCents: 100000 }]);

  it("一次換匯 4.08：HK$55 → 224、HK$12.5 → 51", () => {
    expect(cashRateString(one)).toBe("4.0800");
    expect(cashTwd(5500, one)).toBe(224);
    expect(cashTwd(1250, one)).toBe(51);
  });

  it("兩次換匯取平均 4.0571：HK$10 → 41", () => {
    expect(cashRateString(two)).toBe("4.0571");
    expect(cashTwd(1000, two)).toBe(41);
  });

  it("剛好 .5 時進位", () => {
    expect(cashTwd(50, exchangeTotals([{ twdAmount: 1, foreignAmountCents: 100 }]))).toBe(1);
  });

  it("沒有換匯時無法換算", () => {
    expect(cashTwd(1000, { twd: 0, cents: 0 })).toBeNull();
    expect(cashRateString({ twd: 0, cents: 0 })).toBeNull();
  });
});

describe("分攤與入帳", () => {
  it("平分時付錢的人多負擔尾數", () => {
    expect(tripShares(1231, "owner", "equal")).toEqual({ owner: 616, companion: 615 });
    expect(tripShares(1231, "companion", "equal")).toEqual({ owner: 615, companion: 616 });
    expect(tripShares(3300, "owner", "owner")).toEqual({ owner: 3300, companion: 0 });
    expect(tripShares(2050, "owner", "companion")).toEqual({ owner: 0, companion: 2050 });
  });

  it("平分：付錢的人記代墊付款，另一位記他人代付", () => {
    expect(postingFor("owner", 1230, "owner", "equal")).toEqual({ kind: "split_payment", paymentTotal: 1230, amount: 615, debtAmount: 615 });
    expect(postingFor("companion", 1230, "owner", "equal")).toEqual({ kind: "paid_by_other", amount: 615 });
  });

  it("付錢的人自己的：只記一般支出", () => {
    expect(postingFor("owner", 3300, "owner", "owner")).toEqual({ kind: "expense", amount: 3300 });
    expect(postingFor("companion", 3300, "owner", "owner")).toBeNull();
  });

  it("另一位的：付錢的人代墊全額，另一位他人代付全額", () => {
    expect(postingFor("owner", 2050, "owner", "companion")).toEqual({ kind: "split_payment", paymentTotal: 2050, amount: 0, debtAmount: 2050 });
    expect(postingFor("companion", 2050, "owner", "companion")).toEqual({ kind: "paid_by_other", amount: 2050 });
  });

  it("同行的人付自己的：建立者帳本不記", () => {
    expect(postingFor("owner", 500, "companion", "companion")).toBeNull();
    expect(postingFor("companion", 500, "companion", "companion")).toEqual({ kind: "expense", amount: 500 });
  });
});

describe("旅行統計", () => {
  const exchanges = [{ twdAmount: 10200, foreignAmountCents: 250000 }];
  const expenses = [
    { spentOn: "2026-11-20", tripCategory: "food" as const, method: "card" as const, foreignAmountCents: 30000, twdAmount: 1230, payer: "owner" as const, split: "equal" as const },
    { spentOn: "2026-11-20", tripCategory: "transport" as const, method: "twd" as const, foreignAmountCents: null, twdAmount: 480, payer: "companion" as const, split: "equal" as const },
    { spentOn: "2026-11-21", tripCategory: "food" as const, method: "cash" as const, foreignAmountCents: 5000, twdAmount: 204, payer: "owner" as const, split: "equal" as const },
    { spentOn: "2026-11-22", tripCategory: "shopping" as const, method: "card" as const, foreignAmountCents: 80000, twdAmount: 3300, payer: "owner" as const, split: "owner" as const },
    { spentOn: "2026-11-22", tripCategory: "shopping" as const, method: "card" as const, foreignAmountCents: 50000, twdAmount: 2050, payer: "owner" as const, split: "companion" as const },
  ];

  it("合計、每人負擔、分類、每天與現金", () => {
    const stats = tripStatistics(expenses, exchanges, "2026-11-20");
    expect(stats.totals).toEqual({ twd: 7264, foreign: "1650" });
    expect(stats.shares).toEqual({ owner: 4257, companion: 3007 });
    expect(stats.byCategory).toEqual([{ tripCategory: "shopping", twd: 5350 }, { tripCategory: "food", twd: 1434 }, { tripCategory: "transport", twd: 480 }]);
    expect(stats.byDay).toEqual([{ date: "2026-11-20", twd: 1710 }, { date: "2026-11-21", twd: 204 }, { date: "2026-11-22", twd: 5350 }]);
    expect(stats.cash).toEqual({ exchangedForeign: "2500", exchangedTwd: 10200, rate: "4.0800", spentForeign: "50", remainingForeign: "2450" });
  });

  it("早於開始日的支出合併成出發前，排在最前面", () => {
    const stats = tripStatistics([
      ...expenses,
      { spentOn: "2026-10-15", tripCategory: "transport", method: "twd", foreignAmountCents: null, twdAmount: 9000, payer: "owner", split: "equal" },
      { spentOn: "2026-11-02", tripCategory: "lodging", method: "twd", foreignAmountCents: null, twdAmount: 6000, payer: "owner", split: "equal" },
    ], exchanges, "2026-11-20");
    expect(stats.byDay[0]).toEqual({ date: null, twd: 15000 });
    expect(stats.byDay).toHaveLength(4);
  });
});
