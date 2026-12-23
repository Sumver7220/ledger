import { addMonths } from "@/shared/domain/month";
import { prisma } from "@/shared/server/db/prisma";
import { monthDate } from "./fixed-plans";
import { commitmentForecast, FORECAST_MONTHS, monthlyCommitment, type CommitmentPeriod, type CommitmentPlan } from "@/features/plans/domain/monthly-commitment";

const toMonth = (date: Date) => date.toISOString().slice(0, 7);

async function loadCommitmentInputs(ledgerId: string, fromMonth: string, toMonthInclusive: string) {
  const [plans, periods] = await Promise.all([
    prisma.plan.findMany({ where: { ledgerId }, select: { id: true, name: true, kind: true, status: true, startMonth: true, endMonth: true, plannedAmount: true, totalPeriods: true, schedule: true, daysOfMonth: true } }),
    prisma.planPeriod.findMany({
      where: { ledgerId, periodMonth: { gte: monthDate(fromMonth), lte: monthDate(toMonthInclusive) } },
      select: { planId: true, sequence: true, periodMonth: true, status: true, plannedAmount: true, transaction: { select: { amount: true } } },
    }),
  ]);
  return {
    plans: plans.map((plan): CommitmentPlan => ({ ...plan, startMonth: toMonth(plan.startMonth), endMonth: plan.endMonth ? toMonth(plan.endMonth) : null })),
    periods: periods.map((period): CommitmentPeriod => ({ planId: period.planId, sequence: period.sequence, periodMonth: toMonth(period.periodMonth), status: period.status, plannedAmount: period.plannedAmount, transactionAmount: period.transaction?.amount ?? null })),
  };
}

/** 所選月份的每月固定要付（總覽用）。 */
export async function getMonthlyCommitment(ledgerId: string, month: string) {
  const { plans, periods } = await loadCommitmentInputs(ledgerId, month, month);
  return monthlyCommitment(plans, periods, month);
}

/** 所選月份的每月固定要付與起算 6 個月的預估（固定與分期看板用）。 */
export async function getCommitmentWithForecast(ledgerId: string, month: string) {
  // 往前多讀一個月，才判斷得出哪個分期在所選月份前一個月付完。
  const { plans, periods } = await loadCommitmentInputs(ledgerId, addMonths(month, -1), addMonths(month, FORECAST_MONTHS - 1));
  return { commitment: monthlyCommitment(plans, periods, month), forecast: commitmentForecast(plans, periods, month) };
}
