import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { deletePlan, readPlan } from "@/features/plans/server/plans";

type RouteContext = { params: Promise<{ planId: string }> };

export const GET = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId } = await params;
  return Response.json(await readPlan(context.ledger.id, planId));
}, { viewable: true });

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const version = requireVersion(request);
  const { planId } = await params;
  await deletePlan(context.ledger.id, planId, version);
  return new Response(null, { status: 204 });
});
