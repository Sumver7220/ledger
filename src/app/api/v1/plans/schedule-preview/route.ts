import { jsonError, monthRange } from "@/server/ledger-context";
import { withLedger } from "@/server/http/with-ledger";
import { currentTaipeiMonth, previewPlanSchedule } from "@/server/fixed-plans";

export const GET = withLedger(async (request) => {
  const url = new URL(request.url);
  const dayOfMonth = Number(url.searchParams.get("dayOfMonth"));
  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) return jsonError(422, "DAY_OF_MONTH_INVALID", "扣款日不正確");
  const startMonth = url.searchParams.get("startMonth") ?? currentTaipeiMonth();
  if (!monthRange(startMonth)) return jsonError(422, "MONTH_INVALID", "月份不正確");
  const count = Number(url.searchParams.get("count") ?? 6);
  if (!Number.isInteger(count) || count < 1 || count > 24) return jsonError(422, "VALIDATION_FAILED", "預覽次數須介於 1 到 24");
  const dates = previewPlanSchedule(startMonth, dayOfMonth, count);
  return Response.json({ dates, note: "沒有該日的月份會排在當月最後一天" });
});
