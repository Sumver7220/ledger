import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { readVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { findPaymentSourceToEdit, toPaymentSourceView, updatePaymentSource } from "@/features/settings/server/payment-sources";

type RouteContext = { params: Promise<{ paymentSourceId: string }> };
const schema = z.object({ name: z.string().trim().min(1).max(40).optional(), archive: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0);

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { paymentSourceId } = await params;
  const source = await findPaymentSourceToEdit(context.ledger.id, paymentSourceId, readVersion(request));
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "PAYMENT_SOURCE_NAME_REQUIRED", "缺少付款來源名稱");
  return Response.json(toPaymentSourceView(await updatePaymentSource(context.ledger.id, source, parsed.data)));
});
