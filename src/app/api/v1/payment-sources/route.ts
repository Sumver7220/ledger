import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { createPaymentSource, toPaymentSourceView } from "@/features/settings/server/payment-sources";

const schema = z.object({ name: z.string().trim().min(1).max(40), sourceType: z.enum(["cash", "credit_card", "bank_account", "e_wallet", "other"]) });

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "PAYMENT_SOURCE_NAME_REQUIRED", "缺少付款來源名稱");
  return Response.json(toPaymentSourceView(await createPaymentSource(context.ledger.id, parsed.data)), { status: 201 });
});
