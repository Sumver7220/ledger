import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountOrZeroSchema, amountSchema } from "@/shared/server/http/schemas";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { recordRefund } from "@/features/transactions/server/refunds";
import { assertNotTripManaged } from "@/features/trips/server/postings";

type RouteContext = { params: Promise<{ transactionId: string }> };
const schema = z.object({
  refundDate: z.iso.date(), amount: amountSchema,
  selfAmount: amountOrZeroSchema.optional(),
  allocations: z.array(z.object({ debtId: z.string().uuid(), amount: amountSchema })).optional(),
});

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "請輸入有效退款日期與金額");
  const { transactionId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, transactionId });
  return idempotentResponse(await recordRefund(context.ledger.id, transactionId, parsed.data, request.headers.get("idempotency-key") ?? undefined));
});
