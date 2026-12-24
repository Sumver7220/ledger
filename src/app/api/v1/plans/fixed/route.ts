import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema, paymentMethodSchema } from "@/shared/server/http/schemas";
import { monthRange } from "@/shared/domain/month";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { validDay } from "@/features/plans/domain/plan-schedule";
import { createFixedPlan, type FixedPlanSchedule } from "@/features/plans/server/create-plan";
import { isPlanDate } from "@/features/plans/server/plan-dates";

const schema = z.object({ name: z.string().trim().min(1).max(80), plannedAmount: amountSchema, categoryId: z.string().uuid(), paymentSourceId: z.string().uuid(), paymentMethod: paymentMethodSchema.optional(), dayOfMonth: z.number().int().optional(), daysOfMonth: z.array(z.number().int()).optional(), dates: z.array(z.string()).optional(), startMonth: z.string().optional(), endMonth: z.string().optional(), active: z.boolean() });

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const dayIssue = parsed.error.issues.some((issue) => issue.path[0] === "dayOfMonth");
    if (dayIssue) return jsonError(422, "DAY_OF_MONTH_INVALID", "扣款日不正確");
    return jsonError(422, "REQUIRED_FIELD_MISSING", "缺少必填欄位");
  }
  const input = parsed.data;
  // 扣款方式二擇一：每月幾號（daysOfMonth，或舊欄位 dayOfMonth）＋開始月份，或指定日期（dates）。
  const monthly = input.daysOfMonth !== undefined || input.dayOfMonth !== undefined;
  if ((monthly && input.dates !== undefined) || (input.daysOfMonth !== undefined && input.dayOfMonth !== undefined)) return jsonError(422, "PLAN_SCHEDULE_CONFLICT", "扣款方式只能選一種");
  if (!monthly && input.dates === undefined) return jsonError(422, "REQUIRED_FIELD_MISSING", "缺少必填欄位");
  const picked = input.dates ?? input.daysOfMonth ?? [input.dayOfMonth!];
  if (!picked.length) return jsonError(422, "PLAN_DATES_REQUIRED", "請至少選一個扣款日期");
  if (monthly ? !(picked as number[]).every(validDay) : !(picked as string[]).every(isPlanDate)) return jsonError(422, monthly ? "DAY_OF_MONTH_INVALID" : "VALIDATION_FAILED", monthly ? "扣款日不正確" : "日期不正確");
  if (new Set<number | string>(picked).size !== picked.length) return jsonError(422, "PLAN_DATE_DUPLICATE", "扣款日期重複");
  const dates = input.dates ? [...input.dates].sort() : null;
  const startMonth = dates ? dates[0].slice(0, 7) : input.startMonth;
  if (!startMonth) return jsonError(422, "REQUIRED_FIELD_MISSING", "缺少必填欄位");
  const endMonth = dates ? undefined : input.endMonth;
  if (!monthRange(startMonth) || (endMonth && !monthRange(endMonth))) return jsonError(422, "MONTH_INVALID", "月份不正確");
  if (endMonth && endMonth < startMonth) return jsonError(422, "MONTH_INVALID", "結束月份不可早於開始月份");
  const schedule: FixedPlanSchedule = dates ? { kind: "dates", dates } : { kind: "monthly", days: picked as number[], startMonth, endMonth };
  return idempotentResponse(await createFixedPlan(context.ledger, input, schedule, request.headers.get("idempotency-key") ?? undefined));
});
