import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { editPlanDates } from "@/features/plans/server/change-plan";
import { isPlanDate } from "@/features/plans/server/plan-dates";

type RouteContext = { params: Promise<{ planId: string }> };
const schema = z.object({ add: z.array(z.string()).default([]), remove: z.array(z.string()).default([]) });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const version = requireVersion(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || ![...parsed.data.add, ...parsed.data.remove].every(isPlanDate)) return jsonError(422, "VALIDATION_FAILED", "日期不正確");
  const { planId } = await params;
  return Response.json(await editPlanDates(context.ledger.id, planId, version, parsed.data.add, parsed.data.remove));
});
