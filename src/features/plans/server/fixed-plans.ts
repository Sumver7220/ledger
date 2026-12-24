import type { Prisma } from "@/generated/prisma/client";
import { addMonths } from "@/shared/domain/month";
import { monthNumber, monthSlots, monthlySequence } from "@/features/plans/domain/plan-schedule";

export function monthDate(month: string) { return new Date(`${month}-01T00:00:00.000Z`); }

export function dueDate(month: string, dayOfMonth: number) {
  const [year, number] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const day = Math.min(dayOfMonth, lastDay);
  return { date: new Date(Date.UTC(year, number - 1, day)), movedToMonthEnd: day !== dayOfMonth };
}

/** 每月幾號的接下來 count 個扣款日（一個月多天時一天算一筆）。days 必須已經由小到大排好。 */
export function previewPlanSchedule(startMonth: string, days: number[], count: number) {
  const dates: Array<{ month: string; dueDate: string; movedToMonthEnd: boolean }> = [];
  for (let month = startMonth; dates.length < count; month = addMonths(month, 1)) {
    for (const slot of monthSlots(month, days)) if (dates.length < count) dates.push({ month, dueDate: slot.dueDate, movedToMonthEnd: slot.movedToMonthEnd });
  }
  return dates;
}

type MonthlyPlan = { id: string; ledgerId: string; schedule: "monthly" | "dates"; startMonth: Date; endMonth: Date | null; daysOfMonth: number[]; plannedAmount: number | null };

function monthlyPeriods(plan: MonthlyPlan, throughMonth: string) {
  if (plan.schedule !== "monthly" || plan.plannedAmount === null || !plan.daysOfMonth.length || plan.startMonth > monthDate(throughMonth)) return [];
  const start = plan.startMonth.toISOString().slice(0, 7);
  const through = plan.endMonth ? (plan.endMonth.toISOString().slice(0, 7) < throughMonth ? plan.endMonth.toISOString().slice(0, 7) : throughMonth) : throughMonth;
  const periods = [];
  for (let month = start; month <= through; month = addMonths(month, 1)) {
    const number = monthNumber(start, month);
    for (const slot of monthSlots(month, plan.daysOfMonth)) {
      periods.push({ ledgerId: plan.ledgerId, planId: plan.id, sequence: monthlySequence(number, slot.dayIndex, plan.daysOfMonth.length), periodMonth: monthDate(month), dueDate: new Date(`${slot.dueDate}T00:00:00.000Z`), plannedAmount: plan.plannedAmount, status: "pending" as const });
    }
  }
  return periods;
}

/** 每月幾號的固定支出補建到 throughMonth 的各期，所有計畫一次寫入；已經有的期不動。指定日期的期在建立或加日期時就寫好，不用補。 */
export async function materializeFixedPeriods(client: Prisma.TransactionClient, plans: MonthlyPlan[], throughMonth: string) {
  const periods = plans.flatMap((plan) => monthlyPeriods(plan, throughMonth));
  if (periods.length) await client.planPeriod.createMany({ data: periods, skipDuplicates: true });
}

export function planPeriodEligibilityError(
  plan: { status: string; startMonth: Date; endMonth: Date | null },
  period: { status: string; periodMonth: Date },
) {
  if (period.status === "posted") return "PERIOD_ALREADY_POSTED";
  if (period.status === "skipped") return "PERIOD_ALREADY_SKIPPED";
  if (plan.status !== "active" || period.periodMonth < plan.startMonth || (plan.endMonth && period.periodMonth > plan.endMonth)) {
    return "PERIOD_OUT_OF_PLAN_RANGE";
  }
  return null;
}
