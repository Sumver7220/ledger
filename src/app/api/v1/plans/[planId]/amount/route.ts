import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { planInclude, planSummary } from "@/features/plans/server/fixed-plans";
import { prisma } from "@/shared/server/db/prisma";
import { adjustedLastPeriodAmount } from "@/features/plans/domain/installment-financials";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ planId: string }> };
const schema = z.object({ scope: z.enum(["this_period", "future"]), sequence: z.number().int().min(1), newAmount: amountSchema });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "金額不正確");
  const { planId } = await params;
  const { scope, sequence, newAmount } = parsed.data;
  const plan = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT plan_id FROM plans WHERE plan_id = ${planId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const existing = await tx.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { orderBy: { sequence: "asc" } } } });
    if (!existing) throw new DomainError("PLAN_NOT_FOUND");
    if (existing.version !== version) throw new DomainError("VERSION_CONFLICT");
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
    await tx.planPeriod.updateMany({ where: { ledgerId: context.ledger.id, planId, id: { in: selected.map((period) => period.id) } }, data: { plannedAmount: newAmount } });
    await tx.plan.update({ where: { id: planId }, data: { ...(existing.kind === "fixed" && scope === "future" ? { plannedAmount: newAmount } : {}), version: { increment: 1 } } });
    return tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { orderBy: [{ dueDate: "asc" }, { sequence: "asc" }], include: { transaction: { select: { amount: true } } } } } });
  });
  return Response.json({ ...planSummary(plan), periods: plan.periods.map((period) => ({ ...period, periodId: period.id, planName: plan.name, planKind: plan.kind, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), transactionAmount: period.transaction?.amount ?? null })) });
});
