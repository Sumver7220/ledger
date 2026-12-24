import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema, paymentMethodSchema } from "@/shared/server/http/schemas";
import { monthRange } from "@/shared/domain/month";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { createInstallmentPlan } from "@/features/plans/server/create-plan";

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
  return idempotentResponse(await createInstallmentPlan(context.ledger, input, request.headers.get("idempotency-key") ?? undefined));
});
