import { withLedger } from "@/shared/server/access/with-ledger";
import { assertImportId, cancelDataImport } from "@/features/data-transfer/server/data-imports";

export const POST = withLedger(async (request, context, { params }: RouteContext<"/api/v1/data-imports/[importId]/cancel">) => {
  const { importId } = await params;
  assertImportId(importId);
  return Response.json(await cancelDataImport(context.ledger.id, importId));
});
