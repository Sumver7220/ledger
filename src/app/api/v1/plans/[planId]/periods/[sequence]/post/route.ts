import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { periodSummary, planInclude, planPeriodEligibilityError, planSummary } from "@/features/plans/server/fixed-plans";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { adjustedLastPeriodAmount } from "@/features/plans/domain/installment-financials";
import { DomainError } from "@/shared/domain/errors";
import { idempotentResponse, writeOnce } from "@/shared/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";

type RouteContext = { params: Promise<{ planId: string; sequence: string }> };
const schema = z.object({ actualAmount: amountSchema.optional(), transactionDate: z.iso.date().optional(), note: z.string().max(500).optional() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId, sequence: sequenceText } = await params;
  const sequence = Number(sequenceText);
  if (!Number.isInteger(sequence) || sequence < 1) return jsonError(404, "PERIOD_NOT_FOUND", "找不到這一期");
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "金額不正確");
  // 收據比對包含計畫與期別：同一把鍵用在另一期時回 IDEMPOTENCY_CONFLICT，而不是誤回另一期的結果（004 FR-002）。
  const input = { planId, sequence, ...parsed.data };
  return idempotentResponse(await writeOnce(context.ledger.id, request.headers.get("idempotency-key") ?? undefined, "POST /plans/{planId}/periods/{sequence}/post", input, async (tx) => {
    await tx.$queryRaw`SELECT period_id FROM plan_periods WHERE plan_id = ${planId}::uuid AND ledger_id = ${context.ledger.id}::uuid AND sequence = ${sequence} FOR UPDATE`;
    const plan = await tx.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { where: { sequence }, include: { transaction: { select: { amount: true } } } } } });
    if (!plan) throw new DomainError("PLAN_NOT_FOUND");
    const period = plan.periods[0];
    if (!period) throw new DomainError("PERIOD_NOT_FOUND");
    const eligibilityError = planPeriodEligibilityError(plan, period);
    if (eligibilityError) throw new DomainError(eligibilityError);
    const actualAmount = parsed.data.actualAmount ?? period.plannedAmount;
    if (plan.kind === "installment" && actualAmount !== period.plannedAmount) {
      const lastSequence = plan.totalPeriods ?? 0;
      if (sequence >= lastSequence) throw new DomainError("LAST_PERIOD_ADJUSTMENT_UNAVAILABLE");
      const last = await tx.planPeriod.findFirst({ where: { planId, sequence: lastSequence } });
      if (!last || last.status !== "pending") throw new DomainError("LAST_PERIOD_ADJUSTMENT_UNAVAILABLE");
      const adjusted = adjustedLastPeriodAmount(last.plannedAmount, period.plannedAmount, actualAmount);
      if (adjusted <= 0) throw new DomainError("LAST_PERIOD_INSUFFICIENT");
      await tx.planPeriod.update({ where: { id: last.id }, data: { plannedAmount: adjusted } });
    }
    const transaction = await tx.transaction.create({ data: {
      ledgerId: context.ledger.id, kind: "expense", amount: actualAmount,
      title: plan.name, transactionDate: parsed.data.transactionDate ? new Date(`${parsed.data.transactionDate}T00:00:00.000Z`) : period.dueDate,
      categoryId: plan.categoryId, paymentMethod: plan.paymentMethod, paymentSourceId: plan.paymentSourceId,
      note: parsed.data.note, createdVia: plan.kind === "installment" ? "installment_plan" : "fixed_plan",
    } });
    const updatedPeriod = await tx.planPeriod.update({ where: { id: period.id }, data: { status: "posted", postingMethod: "transaction", transactionId: transaction.id }, include: { transaction: { select: { amount: true } } } });
    const freshPlan = await tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId: context.ledger.id }, include: planInclude });
    const freshTransaction = await tx.transaction.findFirstOrThrow({ where: { id: transaction.id, ledgerId: context.ledger.id }, ...transactionView });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    const body = { period: periodSummary(updatedPeriod, freshPlan), plan: planSummary(freshPlan), transaction: toTransactionSummary(freshTransaction) };
    return { body: JSON.parse(JSON.stringify(body)) as Prisma.InputJsonValue, targetType: "transaction", targetId: transaction.id };
  }));
});
