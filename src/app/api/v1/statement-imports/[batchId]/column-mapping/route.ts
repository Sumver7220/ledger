import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { changeColumnMapping } from "@/features/statements/server/statement-batches";

type RouteContext = { params: Promise<{ batchId: string }> };
const schema = z.object({ date: z.string().min(1), amount: z.string().min(1), description: z.string().min(1) });

export const PUT = withLedger(async (request, context, { params }: RouteContext) => {
  const version = requireVersion(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "STATEMENT_COLUMNS_MISSING", "缺少必要欄位");
  const { batchId } = await params;
  return Response.json(await changeColumnMapping(context.ledger.id, batchId, version, parsed.data));
});
