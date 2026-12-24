import { jsonError } from "@/shared/server/http/json-error";
import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { assertImportId, saveImportChoices } from "@/features/data-transfer/server/data-imports";

export const PUT = withLedger(async (request, context, { params }: RouteContext<"/api/v1/data-imports/[importId]/choices">) => {
  const { importId } = await params;
  assertImportId(importId);
  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== "object" || Array.isArray(input)) return jsonError(422, "VALIDATION_FAILED", "匯入選擇格式不正確");
  return Response.json(await saveImportChoices(context.ledger.id, importId, requireVersion(request), input));
});
