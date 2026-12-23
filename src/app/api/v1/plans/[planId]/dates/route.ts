import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { planInclude, planSummary } from "@/features/plans/server/fixed-plans";
import { changePlanDates, isPlanDate } from "@/features/plans/server/plan-dates";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ planId: string }> };
const schema = z.object({ add: z.array(z.string()).default([]), remove: z.array(z.string()).default([]) });

/** 指定日期的固定支出：加日期、拿掉還沒處理的日期。 */
export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || ![...parsed.data.add, ...parsed.data.remove].every(isPlanDate)) return jsonError(422, "VALIDATION_FAILED", "日期不正確");
  const { planId } = await params;
  const plan = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT plan_id FROM plans WHERE plan_id = ${planId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const existing = await tx.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id } });
    if (!existing) throw new DomainError("PLAN_NOT_FOUND");
    if (existing.version !== version) throw new DomainError("VERSION_CONFLICT");
    await changePlanDates(tx, existing, parsed.data.add, parsed.data.remove);
    return tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { orderBy: { dueDate: "asc" }, include: { transaction: { select: { amount: true } } } } } });
  });
  return Response.json({ ...planSummary(plan), periods: plan.periods.map((period) => ({ ...period, periodId: period.id, planName: plan.name, planKind: plan.kind, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), transactionAmount: period.transaction?.amount ?? null })) });
});
