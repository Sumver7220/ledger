import { withLedger } from "@/shared/server/access/with-ledger";
import { ignoreStatementRow } from "@/features/statements/server/statement-rows";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId, rowId } = await params;
  return Response.json(await ignoreStatementRow({ ledgerId: context.ledger.id, batchId, rowId }));
});
