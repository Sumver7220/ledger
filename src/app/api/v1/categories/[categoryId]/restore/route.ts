import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { toCategoryView } from "@/features/settings/server/settings";

type RouteContext = { params: Promise<{ categoryId: string }> };

// 恢復封存的分類。封存時清掉的記帳預設值不會跟著回來。
export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { categoryId } = await params;
  const category = await prisma.category.findFirst({ where: { id: categoryId, ledgerId: context.ledger.id }, include: { parent: true } });
  if (!category) return jsonError(404, "CATEGORY_NOT_FOUND", "找不到分類");
  if (!category.archivedAt) return jsonError(409, "CATEGORY_NOT_ARCHIVED", "分類沒有封存");
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  if (category.version !== version) return jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新");
  // 子類別要掛在使用中的大類底下，大類還在封存時請先恢復大類。
  if (category.parent?.archivedAt) return jsonError(409, "CATEGORY_PARENT_ARCHIVED", "所屬的大類已封存，請先恢復大類");
  const updated = await prisma.category.update({ where: { id: category.id }, data: { archivedAt: null, version: { increment: 1 } } });
  return Response.json(toCategoryView(updated));
});
