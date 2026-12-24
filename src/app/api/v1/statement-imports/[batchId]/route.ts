import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { cancelStatement } from "@/features/statements/server/statement-batches";
import { readStatementImport } from "@/features/statements/server/statement-imports";

type RouteContext = { params: Promise<{ batchId: string }> };

export const GET = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  const batch = await readStatementImport(context.ledger.id, batchId);
  if (!batch) return jsonError(404, "IMPORT_BATCH_NOT_FOUND", "批次不存在");
  return Response.json(batch);
});

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  await cancelStatement(context.ledger.id, batchId);
  return new Response(null, { status: 204 });
}, { errors: { BATCH_ALREADY_CONFIRMED: { message: "批次已確認" } } });
