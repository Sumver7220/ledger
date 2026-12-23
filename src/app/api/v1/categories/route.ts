import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { createCategory, toCategoryView } from "@/features/settings/server/categories";

const schema = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(["income", "expense"]),
  parentCategoryId: z.string().uuid().nullable().optional(),
});

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "CATEGORY_NAME_OR_KIND_REQUIRED", "缺少分類名稱或類型");
  return Response.json(toCategoryView(await createCategory(context.ledger.id, parsed.data)), { status: 201 });
});
