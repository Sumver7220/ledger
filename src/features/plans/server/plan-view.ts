import type { Prisma } from "@/generated/prisma/client";

// 計畫與各期的 API 輸出。

export const planInclude = { category: { include: { parent: { select: { name: true } } } }, paymentSource: true, statusChanges: { orderBy: { effectiveMonth: "desc" } }, periods: { select: { status: true, plannedAmount: true } } } satisfies Prisma.PlanInclude;

/** 計畫明細：含每一期與入帳金額。 */
export const planDetailInclude = { ...planInclude, periods: { orderBy: [{ dueDate: "asc" }, { sequence: "asc" }], include: { transaction: { select: { amount: true } } } } } satisfies Prisma.PlanInclude;

const monthOf = (date: Date) => date.toISOString().slice(0, 7);
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

export function planSummary(plan: Prisma.PlanGetPayload<{ include: typeof planInclude }>) {
  const statusEffectiveMonth = plan.statusChanges[0]?.effectiveMonth.toISOString().slice(0, 7) ?? monthOf(plan.startMonth);
  return {
    planId: plan.id, kind: plan.kind, name: plan.name,
    category: { categoryId: plan.category.id, name: plan.category.name, kind: plan.category.kind, archived: !!plan.category.archivedAt, parentName: plan.category.parent?.name ?? null },
    paymentSource: { paymentSourceId: plan.paymentSource.id, name: plan.paymentSource.name, archived: !!plan.paymentSource.archivedAt },
    paymentMethod: plan.paymentMethod, status: plan.status, statusEffectiveMonth,
    schedule: plan.schedule, daysOfMonth: plan.schedule === "monthly" ? plan.daysOfMonth : null, dayOfMonth: plan.schedule === "monthly" ? plan.daysOfMonth[0] ?? null : null,
    startMonth: monthOf(plan.startMonth),
    endMonth: plan.endMonth ? monthOf(plan.endMonth) : null,
    plannedAmount: plan.plannedAmount, totalAmount: plan.totalAmount, totalPeriods: plan.totalPeriods,
    progress: plan.kind === "installment" ? { processedPeriods: plan.periods.filter((period) => period.status === "posted").length, remainingPeriods: plan.periods.filter((period) => period.status === "pending").length, expectedRemainingAmount: plan.periods.filter((period) => period.status === "pending").reduce((sum, period) => sum + period.plannedAmount, 0) } : null,
    version: plan.version, createdAt: plan.createdAt.toISOString(), updatedAt: plan.updatedAt.toISOString(),
  };
}

/** 各期多帶了資料庫原始欄位（known-issues #13）。 */
export function planDetail(plan: Prisma.PlanGetPayload<{ include: typeof planDetailInclude }>) {
  return {
    ...planSummary(plan),
    periods: plan.periods.map((period) => ({ ...period, periodId: period.id, planName: plan.name, planKind: plan.kind, periodMonth: monthOf(period.periodMonth), dueDate: dayOf(period.dueDate), transactionAmount: period.transaction?.amount ?? null })),
  };
}

export function periodSummary(period: { id: string; planId: string; sequence: number; periodMonth: Date; dueDate: Date; plannedAmount: number; status: string; postingMethod: string | null; transactionId: string | null; transaction: { amount: number } | null }, plan: { id: string; name: string; kind: string }) {
  return {
    periodId: period.id, planId: period.planId, planName: plan.name, planKind: plan.kind,
    sequence: period.sequence, periodMonth: monthOf(period.periodMonth), dueDate: dayOf(period.dueDate),
    plannedAmount: period.plannedAmount, status: period.status, postingMethod: period.postingMethod,
    transactionId: period.transactionId, transactionAmount: period.transaction?.amount ?? null,
  };
}
