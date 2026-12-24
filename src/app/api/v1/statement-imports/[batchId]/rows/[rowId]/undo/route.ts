import { withLedger } from "@/shared/server/access/with-ledger";
import { undoStatementRow } from "@/features/statements/server/statement-row-undo";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId, rowId } = await params;
  const row = await undoStatementRow({ ledgerId: context.ledger.id, batchId, rowId });
  return Response.json({ row: { rowId: row.rowId, status: row.status }, transaction: null });
});
