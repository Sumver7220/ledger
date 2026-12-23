import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { nextCategorySortOrder, toCategoryView } from "@/features/settings/server/settings";

const schema = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(["income", "expense"]),
  parentCategoryId: z.string().uuid().nullable().optional(),
});

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "CATEGORY_NAME_OR_KIND_REQUIRED", "缺少分類名稱或類型");
  const { name, kind, parentCategoryId } = parsed.data;
  // 子類別只有一層：父分類必須是同類型、使用中的大類。
  if (parentCategoryId) {
    const parent = await prisma.category.findFirst({ where: { id: parentCategoryId, ledgerId: context.ledger.id, kind, parentId: null, archivedAt: null } });
    if (!parent) return jsonError(422, "CATEGORY_PARENT_INVALID", "只能加在使用中、同類型的大類底下");
  }
  const sortOrder = await nextCategorySortOrder(context.ledger.id, kind, parentCategoryId ?? null);
  const category = await prisma.category.create({ data: { ledgerId: context.ledger.id, name, kind, parentId: parentCategoryId ?? null, sortOrder } });
  return Response.json(toCategoryView(category), { status: 201 });
});
