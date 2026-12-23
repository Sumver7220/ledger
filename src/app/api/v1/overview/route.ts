import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { getOverview } from "@/features/reports/server/overview";
import { currentTaipeiMonth } from "@/shared/server/clock";

export const GET = withLedger(async (request, context) => {
  const month = new URL(request.url).searchParams.get("month") ?? currentTaipeiMonth();
  const result = await getOverview(context.ledger.id, month, { excludeDebts: context.viewingPartner });
  if (!result) return jsonError(422, "MONTH_INVALID", "月份不正確");
  return Response.json(result);
}, { viewable: true });
