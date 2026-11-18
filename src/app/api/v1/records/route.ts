import { jsonError } from "@/server/ledger-context";
import { withLedger } from "@/server/http/with-ledger";
import { searchRecords } from "@/server/records-search";

export const GET = withLedger(async (request, context) => {
  const result = await searchRecords(context.ledger.id, new URL(request.url).searchParams, { excludeDebts: context.viewingPartner });
  if ("error" in result) return jsonError(422, "FILTER_INVALID", "篩選條件不正確");
  return Response.json(result);
}, { viewable: true });
