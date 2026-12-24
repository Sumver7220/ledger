import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { listStatementImports, uploadStatement } from "@/features/statements/server/statement-batches";

export const GET = withLedger(async (request, context) => {
  const paymentSourceId = new URL(request.url).searchParams.get("paymentSourceId") ?? undefined;
  return Response.json({ items: await listStatementImports(context.ledger.id, paymentSourceId) });
});

export const POST = withLedger(async (request, context) => {
  const form = await request.formData().catch(() => null);
  const paymentSourceId = form?.get("paymentSourceId");
  const file = form?.get("file");
  if (!form || typeof paymentSourceId !== "string" || !(file instanceof File)) return jsonError(422, "FILE_UNREADABLE", "帳單檔案無法讀取");
  return Response.json(await uploadStatement(context.ledger.id, paymentSourceId, file, form.get("columnMapping")), { status: 201 });
});
