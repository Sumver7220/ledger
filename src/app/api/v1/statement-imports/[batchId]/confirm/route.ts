import { withLedger } from "@/shared/server/access/with-ledger";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { confirmStatement } from "@/features/statements/server/statement-batches";

type RouteContext = { params: Promise<{ batchId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  return idempotentResponse(await confirmStatement(context.ledger.id, batchId, request.headers.get("idempotency-key") ?? undefined));
}, { errors: { BATCH_ALREADY_CONFIRMED: { message: "批次已確認" } } });
