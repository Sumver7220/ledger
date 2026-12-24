import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { readVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { findCategoryToRename, renameCategory, toCategoryView } from "@/features/settings/server/categories";

type RouteContext = { params: Promise<{ categoryId: string }> };
const schema = z.object({ name: z.string().trim().min(1).max(40) }).strict();

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { categoryId } = await params;
  const category = await findCategoryToRename(context.ledger.id, categoryId, readVersion(request));
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "CATEGORY_NAME_OR_KIND_REQUIRED", "缺少分類名稱或類型");
  return Response.json(toCategoryView(await renameCategory(category.id, parsed.data.name)));
}, { errors: { CATEGORY_NOT_FOUND: { message: "分類不存在" } } });
