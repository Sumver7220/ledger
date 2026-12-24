import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { skipPeriod } from "@/features/plans/server/plan-periods";

type RouteContext = { params: Promise<{ planId: string; sequence: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId, sequence: sequenceText } = await params;
  const sequence = Number(sequenceText);
  if (!Number.isInteger(sequence) || sequence < 1) return jsonError(404, "PERIOD_NOT_FOUND", "找不到這一期");
  return Response.json(await skipPeriod({ ledgerId: context.ledger.id, planId, sequence }));
});
