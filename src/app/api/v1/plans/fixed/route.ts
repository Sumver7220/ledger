import { z } from "zod";
import { jsonError, monthRange } from "@/server/ledger-context";
import { withLedger } from "@/server/http/with-ledger";
import { currentTaipeiMonth, materializeFixedPeriods, monthDate, planInclude, planSummary, addMonths } from "@/server/fixed-plans";
import { prisma } from "@/server/db/prisma";
import { idempotentResponse, writeOnce } from "@/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";

const schema = z.object({ name: z.string().trim().min(1).max(80), plannedAmount: z.number().int().min(1).max(2_000_000_000), categoryId: z.string().uuid(), paymentSourceId: z.string().uuid(), paymentMethod: z.enum(["cash", "credit_card", "line_pay", "bank_transfer", "other"]).optional(), dayOfMonth: z.number().int(), startMonth: z.string(), endMonth: z.string().optional(), active: z.boolean() });

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const dayIssue = parsed.error.issues.some((issue) => issue.path[0] === "dayOfMonth");
    if (dayIssue) return jsonError(422, "DAY_OF_MONTH_INVALID", "扣款日不正確");
    return jsonError(422, "REQUIRED_FIELD_MISSING", "缺少必填欄位");
  }
  const input = parsed.data;
  if (input.dayOfMonth < 1 || input.dayOfMonth > 31) return jsonError(422, "DAY_OF_MONTH_INVALID", "扣款日不正確");
  if (!monthRange(input.startMonth) || (input.endMonth && !monthRange(input.endMonth))) return jsonError(422, "MONTH_INVALID", "月份不正確");
  if (input.endMonth && input.endMonth < input.startMonth) return jsonError(422, "MONTH_INVALID", "結束月份不可早於開始月份");
  const [category, source] = await Promise.all([
    prisma.category.findFirst({ where: { id: input.categoryId, ledgerId: context.ledger.id, kind: "expense", archivedAt: null } }),
    prisma.paymentSource.findFirst({ where: { id: input.paymentSourceId, ledgerId: context.ledger.id, archivedAt: null } }),
  ]);
  if (!category) return jsonError(422, "CATEGORY_UNAVAILABLE", "支出分類不可用");
  if (!source) return jsonError(422, "PAYMENT_SOURCE_UNAVAILABLE", "付款來源不可用");
  const through = addMonths(currentTaipeiMonth(), 3) > input.startMonth ? addMonths(currentTaipeiMonth(), 3) : input.startMonth;
  return idempotentResponse(await writeOnce(context.ledger.id, request.headers.get("idempotency-key") ?? undefined, "POST /plans/fixed", input, async (tx) => {
    const created = await tx.plan.create({ data: { ledgerId: context.ledger.id, kind: "fixed", name: input.name, categoryId: input.categoryId, paymentSourceId: input.paymentSourceId, paymentMethod: input.paymentMethod ?? context.ledger.defaultPaymentMethod, status: input.active ? "active" : "paused", dayOfMonth: input.dayOfMonth, startMonth: monthDate(input.startMonth), endMonth: input.endMonth ? monthDate(input.endMonth) : null, plannedAmount: input.plannedAmount } });
    await materializeFixedPeriods(tx, created, through);
    const plan = await tx.plan.findFirstOrThrow({ where: { id: created.id, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { orderBy: { sequence: "asc" }, include: { transaction: { select: { amount: true } } } } } });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    return { body: JSON.parse(JSON.stringify({ ...planSummary(plan), periods: plan.periods.map((period) => ({ ...period, periodId: period.id, planName: plan.name, planKind: plan.kind, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), transactionAmount: period.transaction?.amount ?? null })) })) as Prisma.InputJsonValue, targetType: "plan", targetId: plan.id };
  }));
});
