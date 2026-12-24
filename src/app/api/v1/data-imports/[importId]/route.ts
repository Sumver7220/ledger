import { withLedger } from "@/shared/server/access/with-ledger";
import { assertImportId, readDataImport } from "@/features/data-transfer/server/data-imports";

export const GET = withLedger(async (request, context, { params }: RouteContext<"/api/v1/data-imports/[importId]">) => {
  const { importId } = await params;
  assertImportId(importId);
  return Response.json(await readDataImport(context.ledger.id, importId));
});
