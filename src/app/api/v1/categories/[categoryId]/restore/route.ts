import { readVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { restoreCategory, toCategoryView } from "@/features/settings/server/categories";

type RouteContext = { params: Promise<{ categoryId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { categoryId } = await params;
  return Response.json(toCategoryView(await restoreCategory(context.ledger.id, categoryId, readVersion(request))));
});
