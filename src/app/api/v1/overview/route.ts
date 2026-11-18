import { jsonError } from "@/server/ledger-context";
import { withLedger } from "@/server/http/with-ledger";
import { getOverview } from "@/server/overview";
import { now } from "@/server/clock";

function currentTaipeiMonth() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(now());
}

export const GET = withLedger(async (request, context) => {
  const month = new URL(request.url).searchParams.get("month") ?? currentTaipeiMonth();
  const result = await getOverview(context.ledger.id, month, { excludeDebts: context.viewingPartner });
  if (!result) return jsonError(422, "MONTH_INVALID", "月份不正確");
  return Response.json(result);
}, { viewable: true });
