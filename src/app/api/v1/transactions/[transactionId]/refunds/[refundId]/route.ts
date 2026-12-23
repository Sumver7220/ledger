import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountOrZeroSchema, amountSchema } from "@/shared/server/http/schemas";
import { editRefund, removeRefund } from "@/features/transactions/server/refunds";

type RouteContext = { params: Promise<{ transactionId: string; refundId: string }> };
const schema = z.object({
  refundDate: z.iso.date(), amount: amountSchema,
  selfAmount: amountOrZeroSchema.optional(),
  allocations: z.array(z.object({ debtId: z.string().uuid(), amount: amountSchema })).optional(),
});

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const version = requireVersion(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "請輸入有效退款日期與金額");
  const { transactionId, refundId } = await params;
  return Response.json(await editRefund(context.ledger.id, transactionId, refundId, version, parsed.data));
});

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const version = requireVersion(request);
  const { transactionId, refundId } = await params;
  return Response.json(await removeRefund(context.ledger.id, transactionId, refundId, version));
});
