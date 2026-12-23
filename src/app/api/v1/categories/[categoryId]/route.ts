import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { renameCategory, toCategoryView } from "@/features/settings/server/settings";

type RouteContext = { params: Promise<{ categoryId: string }> };
const schema = z.object({ name: z.string().trim().min(1).max(40) }).strict();

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { categoryId } = await params;
  const category = await prisma.category.findFirst({ where: { id: categoryId, ledgerId: context.ledger.id } });
  if (!category) return jsonError(404, "CATEGORY_NOT_FOUND", "分類不存在");

  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  if (category.version !== version) return jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新");

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "CATEGORY_NAME_OR_KIND_REQUIRED", "缺少分類名稱或類型");
  const updated = await renameCategory(category.id, parsed.data.name);
  return Response.json(toCategoryView(updated));
});
