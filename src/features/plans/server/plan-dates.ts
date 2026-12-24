import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/shared/domain/errors";
import { monthDate } from "./fixed-plans";

/** YYYY-MM-DD 且是真的日期。 */
export function isPlanDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** 指定日期的每個日期各一期，sequence 從 firstSequence 依序往下編（只當識別用，不代表日期先後）。 */
export function datePlanPeriods(plan: { id: string; ledgerId: string; plannedAmount: number | null }, dates: string[], firstSequence: number) {
  return dates.map((date, index) => ({
    ledgerId: plan.ledgerId, planId: plan.id, sequence: firstSequence + index,
    periodMonth: monthDate(date.slice(0, 7)), dueDate: new Date(`${date}T00:00:00.000Z`),
    plannedAmount: plan.plannedAmount!, status: "pending" as const,
  }));
}

/**
 * 調整指定日期：加的日期各新增一期待處理，拿掉的日期刪掉那一期（不留略過）。整組成功或整組不變。
 * 計畫必須已鎖定（FOR UPDATE）且版本相符。
 */
export async function changePlanDates(tx: Prisma.TransactionClient, plan: { id: string; ledgerId: string; schedule: string; plannedAmount: number | null }, add: string[], remove: string[]) {
  if (plan.schedule !== "dates") throw new DomainError("PLAN_SCHEDULE_CONFLICT");
  const periods = await tx.planPeriod.findMany({ where: { planId: plan.id }, select: { id: true, sequence: true, dueDate: true, status: true } });
  const byDate = new Map(periods.map((period) => [period.dueDate.toISOString().slice(0, 10), period]));
  if (new Set(add).size !== add.length || add.some((date) => byDate.has(date))) throw new DomainError("PLAN_DATE_DUPLICATE");
  const removing = remove.map((date) => {
    const period = byDate.get(date);
    if (!period) throw new DomainError("PERIOD_NOT_FOUND");
    if (period.status !== "pending") throw new DomainError("PLAN_DATE_PROCESSED");
    return period;
  });
  const remaining = [...byDate.keys()].filter((date) => !remove.includes(date)).concat(add);
  if (!remaining.length) throw new DomainError("PLAN_DATES_REQUIRED");
  if (removing.length) await tx.planPeriod.deleteMany({ where: { id: { in: removing.map((period) => period.id) } } });
  const nextSequence = Math.max(0, ...periods.map((period) => period.sequence)) + 1;
  if (add.length) await tx.planPeriod.createMany({ data: datePlanPeriods(plan, [...add].sort(), nextSequence) });
  // 開始月份跟著最早的日期走，記下本次時的期間檢查才不會擋掉較早加的日期。
  const earliest = remaining.sort()[0];
  await tx.plan.update({ where: { id: plan.id }, data: { startMonth: monthDate(earliest.slice(0, 7)), version: { increment: 1 } } });
}
