import { withLedger } from "@/shared/server/access/with-ledger";
import { retryStatement } from "@/features/statements/server/statement-batches";

type RouteContext = { params: Promise<{ batchId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  return Response.json(await retryStatement(context.ledger.id, batchId));
});
