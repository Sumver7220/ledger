import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { postPeriod } from "@/features/plans/server/plan-periods";

type RouteContext = { params: Promise<{ planId: string; sequence: string }> };
const schema = z.object({ actualAmount: amountSchema.optional(), transactionDate: z.iso.date().optional(), note: z.string().max(500).optional() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId, sequence: sequenceText } = await params;
  const sequence = Number(sequenceText);
  if (!Number.isInteger(sequence) || sequence < 1) return jsonError(404, "PERIOD_NOT_FOUND", "找不到這一期");
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "金額不正確");
  return idempotentResponse(await postPeriod({ ledgerId: context.ledger.id, planId, sequence }, parsed.data, request.headers.get("idempotency-key") ?? undefined));
});
