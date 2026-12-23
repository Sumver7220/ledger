import { z } from "zod";
import { jsonError, monthRange } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema, paymentMethodSchema } from "@/shared/server/http/schemas";
import { dueDate, monthDate, planInclude, planSummary } from "@/features/plans/server/fixed-plans";
import { prisma } from "@/shared/server/db/prisma";
import { idempotentResponse, writeOnce } from "@/shared/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";
import { distributeInstallmentAmount, isCarriedOverPeriod } from "@/features/plans/domain/installment-financials";

const schema = z.object({
  name: z.string().trim().min(1).max(80), totalAmount: amountSchema,
  totalPeriods: z.number().int().min(1).max(360), startMonth: z.string(), dayOfMonth: z.number().int().min(1).max(31),
  categoryId: z.string().uuid(), paymentSourceId: z.string().uuid(),
  paymentMethod: paymentMethodSchema.optional(),
  periodAmounts: z.array(z.number().int().min(1)).optional(),
  carryOver: z.object({ processedPeriods: z.number().int().min(0), backfillTransactions: z.boolean().optional() }).optional(),
}).refine((value) => !!value.periodAmounts || value.totalPeriods <= value.totalAmount, { path: ["totalPeriods"], message: "每期金額須大於零" });

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const periodsIssue = parsed.error.issues.find((issue) => issue.path[0] === "totalPeriods" && issue.code === "too_small");
    if (periodsIssue) return jsonError(422, "PERIOD_COUNT_INVALID", "期數不正確");
    return jsonError(422, "VALIDATION_FAILED", "請確認分期資料與期數");
  }
  const input = parsed.data;
  if (!monthRange(input.startMonth)) return jsonError(422, "MONTH_INVALID", "月份不正確");
  if (input.carryOver && input.carryOver.processedPeriods > input.totalPeriods) return jsonError(422, "PROCESSED_EXCEEDS_TOTAL", "已處理期數超過總期數");
  if (input.carryOver && input.carryOver.processedPeriods > 0 && input.carryOver.backfillTransactions === undefined) {
    return jsonError(422, "BACKFILL_CHOICE_REQUIRED", "請選擇是否補建歷史交易");
  }
  if (input.periodAmounts && (input.periodAmounts.length !== input.totalPeriods || input.periodAmounts.reduce((sum, amount) => sum + amount, 0) !== input.totalAmount)) return jsonError(422, "INSTALLMENT_SUM_MISMATCH", "各期合計不等於總金額");
  const [category, source] = await Promise.all([
    prisma.category.findFirst({ where: { id: input.categoryId, ledgerId: context.ledger.id, kind: "expense", archivedAt: null } }),
    prisma.paymentSource.findFirst({ where: { id: input.paymentSourceId, ledgerId: context.ledger.id, archivedAt: null } }),
  ]);
  if (!category) return jsonError(422, "CATEGORY_UNAVAILABLE", "支出分類不可用");
  if (!source) return jsonError(422, "PAYMENT_SOURCE_UNAVAILABLE", "付款來源不可用");

  const amounts = input.periodAmounts ?? distributeInstallmentAmount(input.totalAmount, input.totalPeriods);
  return idempotentResponse(await writeOnce(context.ledger.id, request.headers.get("idempotency-key") ?? undefined, "POST /plans/installments", input, async (tx) => {
    const created = await tx.plan.create({ data: {
      ledgerId: context.ledger.id, kind: "installment", name: input.name, categoryId: input.categoryId, paymentSourceId: input.paymentSourceId,
      paymentMethod: input.paymentMethod ?? context.ledger.defaultPaymentMethod, status: "active", daysOfMonth: [input.dayOfMonth],
      startMonth: monthDate(input.startMonth), endMonth: null,
      totalAmount: input.totalAmount, totalPeriods: input.totalPeriods,
    } });
    const periodRows = amounts.map((plannedAmount, index) => {
      const [year, month] = input.startMonth.split("-").map(Number);
      const periodMonth = new Date(Date.UTC(year, month - 1 + index, 1));
      const monthText = periodMonth.toISOString().slice(0, 7);
      const sequence = index + 1;
      const carriedOver = isCarriedOverPeriod(sequence, input.carryOver?.processedPeriods ?? 0, input.carryOver?.backfillTransactions ?? false);
      return {
        ledgerId: context.ledger.id,
        planId: created.id,
        sequence,
        periodMonth,
        dueDate: dueDate(monthText, input.dayOfMonth).date,
        plannedAmount,
        status: carriedOver ? "posted" as const : "pending" as const,
        postingMethod: carriedOver ? "carried_over" as const : undefined,
      };
    });
    if (input.carryOver?.backfillTransactions && input.carryOver.processedPeriods > 0) {
      for (const period of periodRows) {
        const backfill = period.sequence <= input.carryOver.processedPeriods;
        const transaction = backfill ? await tx.transaction.create({ data: {
          ledgerId: context.ledger.id,
          kind: "expense",
          transactionDate: period.dueDate,
          title: created.name,
          categoryId: input.categoryId,
          paymentSourceId: input.paymentSourceId,
          paymentMethod: input.paymentMethod ?? context.ledger.defaultPaymentMethod ?? "cash",
          amount: period.plannedAmount,
          createdVia: "installment_plan",
        } }) : undefined;
        await tx.planPeriod.create({ data: {
          ...period,
          status: backfill ? "posted" : "pending",
          postingMethod: backfill ? "transaction" : null,
          transactionId: transaction?.id ?? null,
        } });
      }
    } else {
      await tx.planPeriod.createMany({ data: periodRows });
    }
    const plan = await tx.plan.findFirstOrThrow({ where: { id: created.id, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { orderBy: { sequence: "asc" }, include: { transaction: { select: { amount: true } } } } } });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    return { body: JSON.parse(JSON.stringify({ ...planSummary(plan), periods: plan.periods.map((period) => ({ ...period, periodId: period.id, planName: plan.name, planKind: plan.kind, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), transactionAmount: period.transaction?.amount ?? null })) })) as Prisma.InputJsonValue, targetType: "plan", targetId: plan.id };
  }));
});
