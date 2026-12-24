import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { refundStatementRow } from "@/features/statements/server/statement-rows";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };
const schema = z.object({ transactionId: z.string().uuid() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請提供有效的原消費識別");
  const { batchId, rowId } = await params;
  return Response.json(await refundStatementRow({ ledgerId: context.ledger.id, batchId, rowId }, parsed.data.transactionId));
});
