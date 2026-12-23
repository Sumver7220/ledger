import { z } from "zod";
import { jsonError, monthRange } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { currentTaipeiMonth } from "@/shared/server/clock";
import { monthDate, planInclude, planSummary } from "@/features/plans/server/fixed-plans";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ planId: string }> };
const schema = z.object({ targetStatus: z.enum(["active", "paused", "ended"]), effectiveMonth: z.string().optional() });
export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "狀態不正確");
  const effectiveMonth = parsed.data.effectiveMonth ?? currentTaipeiMonth();
  if (!monthRange(effectiveMonth)) return jsonError(422, "MONTH_INVALID", "月份不正確");
  const { planId } = await params;
  try {
    const plan = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT plan_id FROM plans WHERE plan_id = ${planId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
      const existing = await tx.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id }, include: planInclude });
      if (!existing) throw new DomainError("PLAN_NOT_FOUND");
      if (existing.version !== version) throw new DomainError("VERSION_CONFLICT");
      const legal = existing.status !== parsed.data.targetStatus && existing.status !== "ended" && !(existing.status === "paused" && parsed.data.targetStatus === "paused");
      if (!legal) throw new DomainError("PLAN_STATUS_TRANSITION_INVALID");
      const updated = await tx.plan.update({ where: { id: planId }, data: { status: parsed.data.targetStatus, version: { increment: 1 } } });
      await tx.planStatusChange.create({ data: { ledgerId: context.ledger.id, planId, status: parsed.data.targetStatus, effectiveMonth: monthDate(effectiveMonth) } });
      return tx.plan.findFirstOrThrow({ where: { id: updated.id, ledgerId: context.ledger.id }, include: planInclude });
    });
    return Response.json(planSummary(plan));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return jsonError(409, "VERSION_CONFLICT", "該月份的計畫狀態已變更");
    throw error;
  }
});
