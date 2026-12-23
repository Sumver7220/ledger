import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { linkPeriod } from "@/features/plans/server/plan-periods";

type RouteContext = { params: Promise<{ planId: string; sequence: string }> };
const schema = z.object({ transactionId: z.string().uuid() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId, sequence: sequenceText } = await params;
  const sequence = Number(sequenceText);
  if (!Number.isInteger(sequence) || sequence < 1) return jsonError(404, "PERIOD_NOT_FOUND", "找不到這一期");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請選擇要連結的支出紀錄");
  return Response.json(await linkPeriod({ ledgerId: context.ledger.id, planId, sequence }, parsed.data.transactionId));
});
