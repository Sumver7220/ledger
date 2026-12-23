import { z } from "zod";
import { jsonError, monthRange } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema, paymentMethodSchema } from "@/shared/server/http/schemas";
import { currentTaipeiMonth } from "@/shared/server/clock";
import { materializeFixedPeriods, monthDate, planInclude, planSummary, addMonths } from "@/features/plans/server/fixed-plans";
import { prisma } from "@/shared/server/db/prisma";
import { idempotentResponse, writeOnce } from "@/shared/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";
import { normalizeDays, validDay } from "@/features/plans/domain/plan-schedule";
import { datePlanPeriods, isPlanDate } from "@/features/plans/server/plan-dates";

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
  const [category, source] = await Promise.all([
    prisma.category.findFirst({ where: { id: input.categoryId, ledgerId: context.ledger.id, kind: "expense", archivedAt: null } }),
    prisma.paymentSource.findFirst({ where: { id: input.paymentSourceId, ledgerId: context.ledger.id, archivedAt: null } }),
  ]);
  if (!category) return jsonError(422, "CATEGORY_UNAVAILABLE", "支出分類不可用");
  if (!source) return jsonError(422, "PAYMENT_SOURCE_UNAVAILABLE", "付款來源不可用");
  const through = addMonths(currentTaipeiMonth(), 3) > startMonth ? addMonths(currentTaipeiMonth(), 3) : startMonth;
  return idempotentResponse(await writeOnce(context.ledger.id, request.headers.get("idempotency-key") ?? undefined, "POST /plans/fixed", input, async (tx) => {
    const created = await tx.plan.create({ data: { ledgerId: context.ledger.id, kind: "fixed", name: input.name, categoryId: input.categoryId, paymentSourceId: input.paymentSourceId, paymentMethod: input.paymentMethod ?? context.ledger.defaultPaymentMethod, status: input.active ? "active" : "paused", schedule: dates ? "dates" : "monthly", daysOfMonth: dates ? [] : normalizeDays(picked as number[]), startMonth: monthDate(startMonth), endMonth: endMonth ? monthDate(endMonth) : null, plannedAmount: input.plannedAmount } });
    if (dates) await tx.planPeriod.createMany({ data: datePlanPeriods(created, dates, 1) });
    else await materializeFixedPeriods(tx, [created], through);
    const plan = await tx.plan.findFirstOrThrow({ where: { id: created.id, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { orderBy: [{ dueDate: "asc" }, { sequence: "asc" }], include: { transaction: { select: { amount: true } } } } } });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    return { body: JSON.parse(JSON.stringify({ ...planSummary(plan), periods: plan.periods.map((period) => ({ ...period, periodId: period.id, planName: plan.name, planKind: plan.kind, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), transactionAmount: period.transaction?.amount ?? null })) })) as Prisma.InputJsonValue, targetType: "plan", targetId: plan.id };
  }));
});
