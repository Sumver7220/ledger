import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { currentTaipeiDate } from "@/shared/server/clock";
import { addMonths } from "@/shared/domain/month";
import { isMonth } from "@/features/reports/domain/spending-periods";
import { analyzeTrend } from "@/features/reports/server/trend";

export const GET = withLedger(async (request, context) => {
  const params = new URL(request.url).searchParams;
  // asOf：伺服器台北今天（N01），趨勢判定結束月份是否已過完以此為準；原本的預設月份與數字口徑不變。
  const asOf = currentTaipeiDate();
  const toMonth = params.get("toMonth") ?? asOf.slice(0, 7);
  const fromMonth = params.get("fromMonth") ?? addMonths(toMonth, -5);
  const monthDistance = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
  if (!isMonth(fromMonth) || !isMonth(toMonth) || fromMonth > toMonth || monthDistance(toMonth) - monthDistance(fromMonth) > 23) {
    return jsonError(422, "RANGE_INVALID", "統計範圍不正確");
  }
  return Response.json(await analyzeTrend(context.ledger.id, { fromMonth, toMonth, asOf }));
}, { viewable: true });
