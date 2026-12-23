import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { currentTaipeiDate } from "@/shared/server/clock";
import { getMonthlySpending } from "@/features/reports/server/monthly-spending";
import { isMonth, spendingPeriods } from "@/features/reports/domain/spending-periods";
import { SPENDING_MODES, type SpendingMode } from "@/features/reports/domain/monthly-spending";

/** groups 參數：逗號分隔、不得為空或重複；省略時三種都回傳。不合法時回傳 null。 */
function parseModes(params: URLSearchParams): readonly SpendingMode[] | null {
  const values = params.getAll("groups");
  if (values.length === 0) return SPENDING_MODES;
  if (values.length > 1) return null;
  const modes = values[0]!.split(",");
  if (modes.some((mode) => !SPENDING_MODES.includes(mode as SpendingMode))) return null;
  if (new Set(modes).size !== modes.length) return null;
  return modes as SpendingMode[];
}

// GET /api/v1/analysis/month（N01）：單月花費去向。asOf 為伺服器台北今天，比較期間與未來日期的唯一基準。
export const GET = withLedger(async (request, context) => {
  const params = new URL(request.url).searchParams;
  const asOf = currentTaipeiDate();
  const months = params.getAll("month");
  const month = months[0] ?? asOf.slice(0, 7);
  const modes = parseModes(params);
  if (months.length > 1 || !isMonth(month) || !modes) return jsonError(422, "RANGE_INVALID", "統計範圍不正確");
  return Response.json(await getMonthlySpending(context.ledger.id, spendingPeriods(month, asOf), modes));
}, { viewable: true });
