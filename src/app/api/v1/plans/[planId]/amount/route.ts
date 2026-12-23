import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { changePlanAmount } from "@/features/plans/server/change-plan";

type RouteContext = { params: Promise<{ planId: string }> };
const schema = z.object({ scope: z.enum(["this_period", "future"]), sequence: z.number().int().min(1), newAmount: amountSchema });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const version = requireVersion(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "金額不正確");
  const { planId } = await params;
  return Response.json(await changePlanAmount(context.ledger.id, planId, version, parsed.data));
});
