import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { planInclude, planSummary } from "@/features/plans/server/fixed-plans";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ planId: string }> };
export const GET = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId } = await params;
  const plan = await prisma.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { orderBy: [{ dueDate: "asc" }, { sequence: "asc" }], include: { transaction: { select: { amount: true } } } } } });
  if (!plan) return jsonError(404, "PLAN_NOT_FOUND", "計畫不存在");
  return Response.json({ ...planSummary(plan), periods: plan.periods.map((period) => ({ ...period, periodId: period.id, planName: plan.name, planKind: plan.kind, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), transactionAmount: period.transaction?.amount ?? null })) });
}, { viewable: true });

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const { planId } = await params;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT plan_id FROM plans WHERE plan_id = ${planId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const plan = await tx.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id } });
    if (!plan) throw new DomainError("PLAN_NOT_FOUND");
    if (plan.version !== version) throw new DomainError("VERSION_CONFLICT");
    await tx.transaction.updateMany({ where: { ledgerId: context.ledger.id, planPeriods: { some: { planId } } }, data: { createdVia: "web", version: { increment: 1 } } });
    await tx.plan.delete({ where: { id: planId } });
  });
  return new Response(null, { status: 204 });
});
