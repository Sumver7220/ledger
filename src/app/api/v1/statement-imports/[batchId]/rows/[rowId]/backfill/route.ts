import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { backfillStatementRow } from "@/features/statements/server/statement-rows";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };
const schema = z.object({ categoryId: z.string().uuid(), title: z.string().trim().min(1).max(120).optional() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請提供支出分類");
  return Response.json(await backfillStatementRow(context.ledger, await params, parsed.data), { status: 201 });
});
