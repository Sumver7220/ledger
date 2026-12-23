import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { periodSummary, planInclude, planPeriodEligibilityError, planSummary } from "@/features/plans/server/fixed-plans";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ planId: string; sequence: string }> };
export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId, sequence: sequenceText } = await params;
  const sequence = Number(sequenceText);
  if (!Number.isInteger(sequence) || sequence < 1) return jsonError(404, "PERIOD_NOT_FOUND", "找不到這一期");
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT period_id FROM plan_periods WHERE plan_id = ${planId}::uuid AND ledger_id = ${context.ledger.id}::uuid AND sequence = ${sequence} FOR UPDATE`;
    const plan = await tx.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { where: { sequence }, include: { transaction: { select: { amount: true } } } } } });
    if (!plan) throw new DomainError("PLAN_NOT_FOUND");
    const period = plan.periods[0];
    if (!period) throw new DomainError("PERIOD_NOT_FOUND");
    const eligibilityError = planPeriodEligibilityError(plan, period);
    if (eligibilityError) throw new DomainError(eligibilityError);
    const updatedPeriod = await tx.planPeriod.update({ where: { id: period.id }, data: { status: "skipped" }, include: { transaction: { select: { amount: true } } } });
    const freshPlan = await tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId: context.ledger.id }, include: planInclude });
    return { period: periodSummary(updatedPeriod, freshPlan), plan: planSummary(freshPlan), transaction: null };
  });
  return Response.json(result);
});
