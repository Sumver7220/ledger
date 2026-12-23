import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { currentTaipeiMonth } from "@/shared/server/clock";
import { monthRange } from "@/shared/domain/month";
import { listPlans } from "@/features/plans/server/plans";

export const GET = withLedger(async (request, context) => {
  const month = new URL(request.url).searchParams.get("month") ?? currentTaipeiMonth();
  if (!monthRange(month)) return jsonError(422, "MONTH_INVALID", "月份不正確");
  return Response.json(await listPlans(context.ledger.id, month));
}, { viewable: true });
