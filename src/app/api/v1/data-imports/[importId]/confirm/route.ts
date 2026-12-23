import { withLedger } from "@/shared/server/access/with-ledger";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { confirmDataImport } from "@/features/data-transfer/server/confirm-import";
import { assertImportId } from "@/features/data-transfer/server/data-imports";

export const POST = withLedger(async (request, context, { params }: RouteContext<"/api/v1/data-imports/[importId]/confirm">) => {
  const { importId } = await params;
  assertImportId(importId);
  return idempotentResponse(await confirmDataImport(context.ledger.id, importId, request.headers.get("idempotency-key") ?? undefined));
});
