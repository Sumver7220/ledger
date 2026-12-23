/**
 * 每月固定要付：某個月被固定支出與分期綁住的錢，不論那一期記下了沒有。
 * 只用於提醒，不計入支出、預算使用或任何統計（FR-074）。
 *
 * 每期金額：已記下的期用實付金額（接續標記沒有交易時用預計金額）；
 * 還沒記下的期只算計畫目前為啟用、且該月在計畫期間內的；略過的期不算。
 * 固定支出還沒具體化的月份，依計畫目前的預計金額 × 該月扣款日數推算；指定日期只算已經挑好的日期，不推算。
 */
import { monthSlots } from "./plan-schedule";

export type CommitmentPlan = {
  id: string;
  name: string;
  kind: "fixed" | "installment";
  status: "active" | "paused" | "ended";
  /** YYYY-MM */
  startMonth: string;
  /** YYYY-MM；沒有結束月份為 null。 */
  endMonth: string | null;
  /** 固定支出的每期預計金額；分期為 null。 */
  plannedAmount: number | null;
  /** 分期總期數；固定支出為 null。 */
  totalPeriods: number | null;
  schedule: "monthly" | "dates";
  /** 每月扣款日，由小到大；指定日期為空陣列。 */
  daysOfMonth: number[];
};

export type CommitmentPeriod = {
  planId: string;
  sequence: number;
  /** YYYY-MM */
  periodMonth: string;
  status: "pending" | "posted" | "skipped";
  plannedAmount: number;
  /** 已記下且有交易時的交易金額。 */
  transactionAmount: number | null;
};

export type MonthlyCommitment = {
  month: string;
  total: number;
  fixed: number;
  installment: number;
  paid: number;
  remaining: number;
  pausedPlanCount: number;
};

export type CommitmentForecastMonth = {
  month: string;
  total: number;
  fixed: number;
  installment: number;
  finishedInstallments: Array<{ planId: string; planName: string; amount: number }>;
};

export const FORECAST_MONTHS = 6;

export function shiftMonth(month: string, count: number) {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + count, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

const inPlanRange = (plan: CommitmentPlan, month: string) => plan.startMonth <= month && (!plan.endMonth || month <= plan.endMonth);
const postedAmount = (period: CommitmentPeriod) => period.transactionAmount ?? period.plannedAmount;

/** 這一期算進該月的金額；不算時回傳 null。 */
function periodCharge(plan: CommitmentPlan, period: CommitmentPeriod, month: string): { amount: number; paid: boolean } | null {
  if (period.status === "posted") return { amount: postedAmount(period), paid: true };
  if (period.status === "skipped") return null;
  return plan.status === "active" && inPlanRange(plan, month) ? { amount: period.plannedAmount, paid: false } : null;
}

/** 某計畫在該月的每一筆金額。 */
function monthCharges(plan: CommitmentPlan, periods: CommitmentPeriod[], month: string) {
  const inMonth = periods.filter((item) => item.planId === plan.id && item.periodMonth === month);
  if (inMonth.length) return inMonth.flatMap((period) => periodCharge(plan, period, month) ?? []);
  // 每月幾號的固定支出還沒具體化的月份：依目前的預計金額 × 該月扣款日數推算。分期在建立時就全部具體化，指定日期只算挑好的日期。
  if (plan.kind === "fixed" && plan.schedule === "monthly" && plan.status === "active" && plan.plannedAmount !== null && inPlanRange(plan, month)) {
    return monthSlots(month, plan.daysOfMonth).map(() => ({ amount: plan.plannedAmount!, paid: false }));
  }
  return [];
}

function monthBreakdown(plans: CommitmentPlan[], periods: CommitmentPeriod[], month: string) {
  const result = { fixed: 0, installment: 0, paid: 0, remaining: 0 };
  for (const plan of plans) {
    for (const charge of monthCharges(plan, periods, month)) {
      result[plan.kind] += charge.amount;
      result[charge.paid ? "paid" : "remaining"] += charge.amount;
    }
  }
  return result;
}

export function monthlyCommitment(plans: CommitmentPlan[], periods: CommitmentPeriod[], month: string): MonthlyCommitment {
  const { fixed, installment, paid, remaining } = monthBreakdown(plans, periods, month);
  return { month, total: fixed + installment, fixed, installment, paid, remaining, pausedPlanCount: plans.filter((plan) => plan.status === "paused").length };
}

/** 最後一期落在上個月、這個月起不用再付的分期。 */
function finishedInstallments(plans: CommitmentPlan[], periods: CommitmentPeriod[], month: string) {
  const previous = shiftMonth(month, -1);
  return plans.flatMap((plan) => {
    if (plan.kind !== "installment" || plan.totalPeriods === null) return [];
    const last = periods.find((item) => item.planId === plan.id && item.sequence === plan.totalPeriods);
    if (!last || last.periodMonth !== previous) return [];
    const charge = periodCharge(plan, last, previous);
    return charge ? [{ planId: plan.id, planName: plan.name, amount: charge.amount }] : [];
  });
}

/** 期資料至少要涵蓋 shiftMonth(month, -1) 到 shiftMonth(month, FORECAST_MONTHS - 1)。 */
export function commitmentForecast(plans: CommitmentPlan[], periods: CommitmentPeriod[], month: string): CommitmentForecastMonth[] {
  return Array.from({ length: FORECAST_MONTHS }, (_, index) => {
    const target = shiftMonth(month, index);
    const { fixed, installment } = monthBreakdown(plans, periods, target);
    return { month: target, total: fixed + installment, fixed, installment, finishedInstallments: finishedInstallments(plans, periods, target) };
  });
}
