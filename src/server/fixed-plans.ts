import type { Prisma } from "@/generated/prisma/client";

export function addMonths(month: string, count: number) {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + count, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthDate(month: string) { return new Date(`${month}-01T00:00:00.000Z`); }

export function dueDate(month: string, dayOfMonth: number) {
  const [year, number] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const day = Math.min(dayOfMonth, lastDay);
  return { date: new Date(Date.UTC(year, number - 1, day)), movedToMonthEnd: day !== dayOfMonth };
}

export function previewPlanSchedule(startMonth: string, dayOfMonth: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const month = addMonths(startMonth, index);
    const scheduled = dueDate(month, dayOfMonth);
    return { month, dueDate: scheduled.date.toISOString().slice(0, 10), movedToMonthEnd: scheduled.movedToMonthEnd };
  });
}

export function currentTaipeiMonth() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(new Date());
}

export async function materializeFixedPeriods(tx: Prisma.TransactionClient, plan: { id: string; ledgerId: string; startMonth: Date; endMonth: Date | null; dayOfMonth: number; plannedAmount: number | null }, throughMonth: string) {
  if (plan.plannedAmount === null || plan.startMonth > monthDate(throughMonth)) return;
  const start = plan.startMonth.toISOString().slice(0, 7);
  const through = plan.endMonth ? (plan.endMonth.toISOString().slice(0, 7) < throughMonth ? plan.endMonth.toISOString().slice(0, 7) : throughMonth) : throughMonth;
  const periods = [];
  for (let month = start, sequence = 1; month <= through; month = addMonths(month, 1), sequence++) {
    const due = dueDate(month, plan.dayOfMonth);
    periods.push({ ledgerId: plan.ledgerId, planId: plan.id, sequence, periodMonth: monthDate(month), dueDate: due.date, plannedAmount: plan.plannedAmount, status: "pending" as const });
  }
  if (periods.length) await tx.planPeriod.createMany({ data: periods, skipDuplicates: true });
}

export const planInclude = { category: { include: { parent: { select: { name: true } } } }, paymentSource: true, statusChanges: { orderBy: { effectiveMonth: "desc" } }, periods: { select: { status: true, plannedAmount: true } } } satisfies Prisma.PlanInclude;

export function planSummary(plan: Prisma.PlanGetPayload<{ include: typeof planInclude }>) {
  const statusEffectiveMonth = plan.statusChanges[0]?.effectiveMonth.toISOString().slice(0, 7) ?? plan.startMonth.toISOString().slice(0, 7);
  return {
    planId: plan.id, kind: plan.kind, name: plan.name,
    category: { categoryId: plan.category.id, name: plan.category.name, kind: plan.category.kind, archived: !!plan.category.archivedAt, parentName: plan.category.parent?.name ?? null },
    paymentSource: { paymentSourceId: plan.paymentSource.id, name: plan.paymentSource.name, archived: !!plan.paymentSource.archivedAt },
    paymentMethod: plan.paymentMethod, status: plan.status, statusEffectiveMonth,
    dayOfMonth: plan.dayOfMonth, startMonth: plan.startMonth.toISOString().slice(0, 7),
    endMonth: plan.endMonth?.toISOString().slice(0, 7) ?? null,
    plannedAmount: plan.plannedAmount, totalAmount: plan.totalAmount, totalPeriods: plan.totalPeriods,
    progress: plan.kind === "installment" ? { processedPeriods: plan.periods.filter((period) => period.status === "posted").length, remainingPeriods: plan.periods.filter((period) => period.status === "pending").length, expectedRemainingAmount: plan.periods.filter((period) => period.status === "pending").reduce((sum, period) => sum + period.plannedAmount, 0) } : null,
    version: plan.version, createdAt: plan.createdAt.toISOString(), updatedAt: plan.updatedAt.toISOString(),
  };
}

export function periodSummary(period: { id: string; planId: string; sequence: number; periodMonth: Date; dueDate: Date; plannedAmount: number; status: string; postingMethod: string | null; transactionId: string | null; transaction: { amount: number } | null }, plan: { id: string; name: string; kind: string }) {
  return {
    periodId: period.id, planId: period.planId, planName: plan.name, planKind: plan.kind,
    sequence: period.sequence, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10),
    plannedAmount: period.plannedAmount, status: period.status, postingMethod: period.postingMethod,
    transactionId: period.transactionId, transactionAmount: period.transaction?.amount ?? null,
  };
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
