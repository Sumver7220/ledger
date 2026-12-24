import { jsonError } from "@/shared/server/http/json-error";
import { monthRange } from "@/shared/domain/month";
import { withLedger } from "@/shared/server/access/with-ledger";
import { currentTaipeiMonth } from "@/shared/server/clock";
import { previewPlanSchedule } from "@/features/plans/server/fixed-plans";
import { normalizeDays, validDay } from "@/features/plans/domain/plan-schedule";

export const GET = withLedger(async (request) => {
  const url = new URL(request.url);
  // daysOfMonth=5,20 可選多天；舊參數 dayOfMonth 等同只有一天。
  const list = url.searchParams.get("daysOfMonth");
  const raw = list !== null ? list.split(",").filter(Boolean).map(Number) : [Number(url.searchParams.get("dayOfMonth"))];
  if (list !== null && !raw.length) return jsonError(422, "PLAN_DATES_REQUIRED", "請至少選一個扣款日期");
  if (!raw.every(validDay)) return jsonError(422, "DAY_OF_MONTH_INVALID", "扣款日不正確");
  const startMonth = url.searchParams.get("startMonth") ?? currentTaipeiMonth();
  if (!monthRange(startMonth)) return jsonError(422, "MONTH_INVALID", "月份不正確");
  const count = Number(url.searchParams.get("count") ?? 6);
  if (!Number.isInteger(count) || count < 1 || count > 24) return jsonError(422, "VALIDATION_FAILED", "預覽次數須介於 1 到 24");
  const dates = previewPlanSchedule(startMonth, normalizeDays(raw), count);
  return Response.json({ dates, note: "沒有該日的月份會排在當月最後一天" });
});
