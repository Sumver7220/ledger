import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { currentTaipeiMonth } from "@/shared/server/clock";
import { monthRange } from "@/shared/domain/month";
import { changePlanStatus } from "@/features/plans/server/change-plan";

type RouteContext = { params: Promise<{ planId: string }> };
const schema = z.object({ targetStatus: z.enum(["active", "paused", "ended"]), effectiveMonth: z.string().optional() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const version = requireVersion(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "狀態不正確");
  const effectiveMonth = parsed.data.effectiveMonth ?? currentTaipeiMonth();
  if (!monthRange(effectiveMonth)) return jsonError(422, "MONTH_INVALID", "月份不正確");
  const { planId } = await params;
  return Response.json(await changePlanStatus(context.ledger.id, planId, version, parsed.data.targetStatus, effectiveMonth));
});
