import { readVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { archiveCategory, toCategoryView } from "@/features/settings/server/categories";

type RouteContext = { params: Promise<{ categoryId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { categoryId } = await params;
  return Response.json(toCategoryView(await archiveCategory(context.ledger.id, categoryId, readVersion(request))));
});
