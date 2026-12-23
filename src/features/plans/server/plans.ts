import { prisma } from "@/shared/server/db/prisma";
import { addMonths } from "@/shared/domain/month";
import { DomainError } from "@/shared/domain/errors";
import { materializeFixedPeriods, monthDate } from "./fixed-plans";
import { getCommitmentWithForecast } from "./monthly-commitment";
import { periodSummary, planDetail, planDetailInclude, planInclude, planSummary } from "./plan-view";

/** 固定與分期頁：這個月待處理與已處理的期、接下來三個月的期，以及所有計畫。 */
export async function listPlans(ledgerId: string, month: string) {
  const upcomingMonth = addMonths(month, 3);
  const plans = await prisma.plan.findMany({ where: { ledgerId }, include: planInclude, orderBy: [{ status: "asc" }, { kind: "asc" }, { name: "asc" }] });
  await materializeFixedPeriods(prisma, plans.filter((item) => item.kind === "fixed"), upcomingMonth);
  const [periods, { commitment, forecast }] = await Promise.all([
    prisma.planPeriod.findMany({
      where: { ledgerId, periodMonth: { lte: monthDate(upcomingMonth) }, plan: { status: "active" } },
      include: { plan: { select: { id: true, name: true, kind: true } }, transaction: { select: { amount: true } } },
      orderBy: [{ dueDate: "asc" }, { plan: { kind: "asc" } }, { plan: { name: "asc" } }],
    }),
    getCommitmentWithForecast(ledgerId, month),
  ]);
  const items = periods.map((period) => periodSummary(period, period.plan));
  return {
    month,
    pendingThisMonth: items.filter((item) => item.periodMonth <= month && item.status === "pending"),
    handledThisMonth: items.filter((item) => item.periodMonth === month && item.status !== "pending"),
    upcoming: items.filter((item) => item.periodMonth > month && item.status === "pending"),
    plans: plans.map(planSummary),
    commitment,
    forecast,
  };
}

export async function readPlan(ledgerId: string, planId: string) {
  const plan = await prisma.plan.findFirst({ where: { id: planId, ledgerId }, include: planDetailInclude });
  if (!plan) throw new DomainError("PLAN_NOT_FOUND");
  return planDetail(plan);
}

/** 刪除計畫；已經入帳的支出保留，改成一般的手動紀錄。 */
export async function deletePlan(ledgerId: string, planId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT plan_id FROM plans WHERE plan_id = ${planId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
    const plan = await tx.plan.findFirst({ where: { id: planId, ledgerId } });
    if (!plan) throw new DomainError("PLAN_NOT_FOUND");
    if (plan.version !== version) throw new DomainError("VERSION_CONFLICT");
    await tx.transaction.updateMany({ where: { ledgerId, planPeriods: { some: { planId } } }, data: { createdVia: "web", version: { increment: 1 } } });
    await tx.plan.delete({ where: { id: planId } });
  });
}
