import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { adjustedLastPeriodAmount } from "@/features/plans/domain/installment-financials";
import { monthDate } from "./fixed-plans";
import { changePlanDates } from "./plan-dates";
import { planDetail, planDetailInclude, planInclude, planSummary } from "./plan-view";

async function lockPlan(tx: Prisma.TransactionClient, ledgerId: string, planId: string) {
  await tx.$queryRaw`SELECT plan_id FROM plans WHERE plan_id = ${planId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
}

function checkPlan<Plan extends { version: number }>(plan: Plan | null, version: number): Plan {
  if (!plan) throw new DomainError("PLAN_NOT_FOUND");
  if (plan.version !== version) throw new DomainError("VERSION_CONFLICT");
  return plan;
}

const readDetail = async (tx: Prisma.TransactionClient, ledgerId: string, planId: string) =>
  planDetail(await tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId }, include: planDetailInclude }));

/** 改某一期，或某一期之後的金額。分期改金額時，差額由最後一期吸收。 */
export async function changePlanAmount(ledgerId: string, planId: string, version: number, input: { scope: "this_period" | "future"; sequence: number; newAmount: number }) {
  const { scope, sequence, newAmount } = input;
  return prisma.$transaction(async (tx) => {
    await lockPlan(tx, ledgerId, planId);
    const existing = checkPlan(await tx.plan.findFirst({ where: { id: planId, ledgerId }, include: { ...planInclude, periods: { orderBy: { sequence: "asc" } } } }), version);
    const target = existing.periods.find((period) => period.sequence === sequence);
    if (!target) throw new DomainError("PERIOD_NOT_FOUND");
    // 「之後」看日期先後：指定日期的 sequence 是加入順序，不代表日期先後。
    const selected = existing.periods.filter((period) => scope === "future" ? period.dueDate >= target.dueDate : period.id === target.id);
    if (selected.some((period) => period.status !== "pending")) throw new DomainError("POSTED_PERIOD_AMOUNT_LOCKED");
    if (existing.kind === "installment") {
      const last = existing.periods.find((period) => period.sequence === existing.totalPeriods);
      if (scope !== "this_period" || !last || last.status !== "pending") throw new DomainError("LAST_PERIOD_POSTED");
      if (sequence === last.sequence) {
        if (newAmount !== target.plannedAmount) throw new DomainError("LAST_PERIOD_POSTED");
      } else {
        const adjusted = adjustedLastPeriodAmount(last.plannedAmount, target.plannedAmount, newAmount);
        if (adjusted <= 0) throw new DomainError("LAST_PERIOD_INSUFFICIENT");
        await tx.planPeriod.update({ where: { id: last.id }, data: { plannedAmount: adjusted } });
      }
    }
    await tx.planPeriod.updateMany({ where: { ledgerId, planId, id: { in: selected.map((period) => period.id) } }, data: { plannedAmount: newAmount } });
    await tx.plan.update({ where: { id: planId }, data: { ...(existing.kind === "fixed" && scope === "future" ? { plannedAmount: newAmount } : {}), version: { increment: 1 } } });
    return readDetail(tx, ledgerId, planId);
  });
}

/** 指定日期的固定支出：加日期、拿掉還沒處理的日期。 */
export async function editPlanDates(ledgerId: string, planId: string, version: number, add: string[], remove: string[]) {
  return prisma.$transaction(async (tx) => {
    await lockPlan(tx, ledgerId, planId);
    const existing = checkPlan(await tx.plan.findFirst({ where: { id: planId, ledgerId } }), version);
    await changePlanDates(tx, existing, add, remove);
    return readDetail(tx, ledgerId, planId);
  });
}

/** 啟用、暫停或結束計畫，從 effectiveMonth 開始算。 */
export async function changePlanStatus(ledgerId: string, planId: string, version: number, targetStatus: "active" | "paused" | "ended", effectiveMonth: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockPlan(tx, ledgerId, planId);
      const existing = checkPlan(await tx.plan.findFirst({ where: { id: planId, ledgerId }, include: planInclude }), version);
      if (existing.status === targetStatus || existing.status === "ended") throw new DomainError("PLAN_STATUS_TRANSITION_INVALID");
      await tx.plan.update({ where: { id: planId }, data: { status: targetStatus, version: { increment: 1 } } });
      await tx.planStatusChange.create({ data: { ledgerId, planId, status: targetStatus, effectiveMonth: monthDate(effectiveMonth) } });
      return planSummary(await tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId }, include: planInclude }));
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") throw new DomainError("VERSION_CONFLICT", undefined, "該月份的計畫狀態已變更");
    throw error;
  }
}
