import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { archiveCategory, toCategoryView } from "@/features/settings/server/settings";

type RouteContext = { params: Promise<{ categoryId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { categoryId } = await params;
  const category = await prisma.category.findFirst({ where: { id: categoryId, ledgerId: context.ledger.id } });
  if (!category) return jsonError(404, "CATEGORY_NOT_FOUND", "找不到分類");
  if (category.archivedAt) return jsonError(409, "CATEGORY_ALREADY_ARCHIVED", "分類不存在或已封存");
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  if (category.version !== version) return jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新");
  const updated = await archiveCategory(context.ledger.id, category.id);
  return Response.json(toCategoryView(updated));
});
