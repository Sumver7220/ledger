import { describe, expect, it } from "vitest";
import { commitmentForecast, monthlyCommitment, type CommitmentPeriod, type CommitmentPlan } from "../../src/features/plans/domain/monthly-commitment";

const fixed = (overrides: Partial<CommitmentPlan> = {}): CommitmentPlan => ({
  id: "video", name: "影音訂閱", kind: "fixed", status: "active", startMonth: "2026-11", endMonth: null, plannedAmount: 99, totalPeriods: null, schedule: "monthly", daysOfMonth: [31], ...overrides,
});
const installment = (overrides: Partial<CommitmentPlan> = {}): CommitmentPlan => ({
  id: "phone", name: "手機", kind: "installment", status: "active", startMonth: "2026-11", endMonth: "2027-01", plannedAmount: null, totalPeriods: 3, schedule: "monthly", daysOfMonth: [15], ...overrides,
});
const period = (planId: string, sequence: number, periodMonth: string, overrides: Partial<CommitmentPeriod> = {}): CommitmentPeriod => ({
  planId, sequence, periodMonth, status: "pending", plannedAmount: planId === "video" ? 99 : 1000, transactionAmount: null, ...overrides,
});
const phonePeriods = [period("phone", 1, "2026-11"), period("phone", 2, "2026-12"), period("phone", 3, "2027-01")];

describe("monthlyCommitment", () => {
  it("記下的期算已付，還沒記下的算還要付，合計不變", () => {
    const result = monthlyCommitment([fixed(), installment()], [period("video", 1, "2026-11", { status: "posted", transactionAmount: 99 }), ...phonePeriods], "2026-11");
    expect(result).toEqual({ month: "2026-11", total: 1099, fixed: 99, installment: 1000, paid: 99, remaining: 1000, pausedPlanCount: 0 });
  });

  it("已記下的期用實付金額；接續標記沒有交易時用預計金額", () => {
    expect(monthlyCommitment([fixed()], [period("video", 1, "2026-11", { status: "posted", transactionAmount: 120 })], "2026-11").total).toBe(120);
    expect(monthlyCommitment([fixed()], [period("video", 1, "2026-11", { status: "posted" })], "2026-11").paid).toBe(99);
  });

  it("略過的期不算", () => {
    expect(monthlyCommitment([fixed(), installment()], [period("video", 1, "2026-11", { status: "skipped" }), ...phonePeriods], "2026-11")).toMatchObject({ total: 1000, fixed: 0 });
  });

  it("暫停中與已結束的計畫只算已記下的期，暫停中另外計數", () => {
    expect(monthlyCommitment([fixed({ status: "paused" }), installment()], [period("video", 1, "2026-11"), ...phonePeriods], "2026-11")).toMatchObject({ total: 1000, pausedPlanCount: 1 });
    expect(monthlyCommitment([fixed({ status: "ended" })], [period("video", 1, "2026-11", { status: "posted", transactionAmount: 99 })], "2026-11")).toMatchObject({ total: 99, paid: 99, pausedPlanCount: 0 });
  });

  it("固定支出還沒具體化的月份依預計金額推算，開始前與結束後不算", () => {
    expect(monthlyCommitment([fixed()], [], "2027-06").total).toBe(99);
    expect(monthlyCommitment([fixed()], [], "2026-10").total).toBe(0);
    expect(monthlyCommitment([fixed({ endMonth: "2026-12" })], [], "2027-01").total).toBe(0);
  });
});

describe("commitmentForecast", () => {
  it("列出 6 個月，分期付完後的第一個月標出少掉的金額", () => {
    const forecast = commitmentForecast([fixed(), installment()], phonePeriods, "2026-11");
    expect(forecast.map((item) => [item.month, item.total])).toEqual([
      ["2026-11", 1099], ["2026-12", 1099], ["2027-01", 1099], ["2027-02", 99], ["2027-03", 99], ["2027-04", 99],
    ]);
    expect(forecast[3].finishedInstallments).toEqual([{ planId: "phone", planName: "手機", amount: 1000 }]);
    expect(forecast.filter((item) => item.finishedInstallments.length)).toHaveLength(1);
  });

  it("最後一期略過或計畫已結束且沒記下時，不標付完", () => {
    const skippedLast = [...phonePeriods.slice(0, 2), period("phone", 3, "2027-01", { status: "skipped" })];
    expect(commitmentForecast([installment()], skippedLast, "2026-11")[3].finishedInstallments).toEqual([]);
    expect(commitmentForecast([installment({ status: "ended" })], phonePeriods, "2026-11")[3].finishedInstallments).toEqual([]);
  });

  it("最後一期在所選月份的前一個月時，第一個月就標出", () => {
    expect(commitmentForecast([installment()], phonePeriods, "2027-02")[0].finishedInstallments).toHaveLength(1);
  });
});

describe("每月多天與指定日期", () => {
  it("每月多天還沒具體化的月份依天數推算", () => {
    const laundry = fixed({ id: "laundry", plannedAmount: 150, daysOfMonth: [5, 20] });
    expect(monthlyCommitment([laundry], [], "2026-12")).toMatchObject({ total: 300, fixed: 300, remaining: 300 });
  });

  it("撞在月底同一天的日子那個月只算一次", () => {
    const parking = fixed({ id: "parking", plannedAmount: 50, daysOfMonth: [30, 31], startMonth: "2027-01" });
    expect(monthlyCommitment([parking], [], "2027-02").total).toBe(50);
    expect(monthlyCommitment([parking], [], "2027-01").total).toBe(100);
  });

  it("已具體化的月份把當月每一期都算進去", () => {
    const laundry = fixed({ id: "laundry", plannedAmount: 150, daysOfMonth: [5, 20], startMonth: "2026-12" });
    const periods = [
      period("laundry", 1, "2026-12", { plannedAmount: 150, status: "posted", transactionAmount: 150 }),
      period("laundry", 2, "2026-12", { plannedAmount: 150 }),
    ];
    expect(monthlyCommitment([laundry], periods, "2026-12")).toMatchObject({ total: 300, paid: 150, remaining: 150 });
  });

  it("指定日期只算挑好的日期，沒有日期的月份是 0", () => {
    const ball = fixed({ id: "ball", plannedAmount: 120, schedule: "dates", daysOfMonth: [], startMonth: "2026-12" });
    const periods = [1, 2, 3, 4].map((sequence) => period("ball", sequence, "2026-12", { plannedAmount: 120 }));
    const forecast = commitmentForecast([ball], periods, "2026-12");
    expect(forecast.map((month) => month.total)).toEqual([480, 0, 0, 0, 0, 0]);
  });
});
