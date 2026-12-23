import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { writeOnce } from "@/shared/server/idempotent-write";
import { adjustedLastPeriodAmount } from "@/features/plans/domain/installment-financials";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { planPeriodEligibilityError } from "./fixed-plans";
import { periodSummary, planInclude, planSummary } from "./plan-view";

type Tx = Prisma.TransactionClient;
type PeriodRef = { ledgerId: string; planId: string; sequence: number };

/** 鎖住還沒處理的一期；已經處理過或不在計畫期間內就拒絕。 */
async function lockPendingPeriod(tx: Tx, { ledgerId, planId, sequence }: PeriodRef) {
  await tx.$queryRaw`SELECT period_id FROM plan_periods WHERE plan_id = ${planId}::uuid AND ledger_id = ${ledgerId}::uuid AND sequence = ${sequence} FOR UPDATE`;
  const plan = await tx.plan.findFirst({ where: { id: planId, ledgerId }, include: { ...planInclude, periods: { where: { sequence }, include: { transaction: { select: { amount: true } } } } } });
  if (!plan) throw new DomainError("PLAN_NOT_FOUND");
  const period = plan.periods[0];
  if (!period) throw new DomainError("PERIOD_NOT_FOUND");
  const eligibilityError = planPeriodEligibilityError(plan, period);
  if (eligibilityError) throw new DomainError(eligibilityError);
  return { plan, period };
}

/** 更新這一期，回傳這一期、整個計畫與入帳的支出。 */
async function finishPeriod(tx: Tx, { ledgerId, planId }: PeriodRef, periodId: string, data: { status: "skipped" } | { status: "posted"; postingMethod: "transaction"; transactionId: string }) {
  const period = await tx.planPeriod.update({ where: { id: periodId }, data, include: { transaction: { select: { amount: true } } } });
  const plan = await tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId }, include: planInclude });
  const transaction = data.status === "posted" ? await tx.transaction.findFirstOrThrow({ where: { id: data.transactionId, ledgerId }, ...transactionView }) : null;
  return { period: periodSummary(period, plan), plan: planSummary(plan), transaction: transaction && toTransactionSummary(transaction) };
}

/** 記下本次：建立一筆支出。分期的實際金額不同時，差額由最後一期吸收。 */
export async function postPeriod(ref: PeriodRef, input: { actualAmount?: number; transactionDate?: string; note?: string }, eventKey?: string) {
  const { ledgerId, planId, sequence } = ref;
  // 收據比對包含計畫與期別：同一把鍵用在另一期時回 IDEMPOTENCY_CONFLICT，而不是誤回另一期的結果（004 FR-002）。
  return writeOnce(ledgerId, eventKey, "POST /plans/{planId}/periods/{sequence}/post", { planId, sequence, ...input }, async (tx) => {
    const { plan, period } = await lockPendingPeriod(tx, ref);
    const actualAmount = input.actualAmount ?? period.plannedAmount;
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
      ledgerId, kind: "expense", amount: actualAmount,
      title: plan.name, transactionDate: input.transactionDate ? new Date(`${input.transactionDate}T00:00:00.000Z`) : period.dueDate,
      categoryId: plan.categoryId, paymentMethod: plan.paymentMethod, paymentSourceId: plan.paymentSourceId,
      note: input.note, createdVia: plan.kind === "installment" ? "installment_plan" : "fixed_plan",
    } });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    const body = await finishPeriod(tx, ref, period.id, { status: "posted", postingMethod: "transaction", transactionId: transaction.id });
    return { body: JSON.parse(JSON.stringify(body)) as Prisma.InputJsonValue, targetType: "transaction", targetId: transaction.id };
  });
}

/** 連結已經記好的支出，不再建立新的一筆。 */
export async function linkPeriod(ref: PeriodRef, transactionId: string) {
  return prisma.$transaction(async (tx) => {
    const { period } = await lockPendingPeriod(tx, ref);
    const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId: ref.ledgerId } });
    if (!transaction || transaction.kind !== "expense") throw new DomainError("LINK_REQUIRES_EXPENSE");
    if (await tx.planPeriod.findFirst({ where: { transactionId: transaction.id } })) throw new DomainError("TRANSACTION_ALREADY_LINKED_TO_PERIOD");
    return finishPeriod(tx, ref, period.id, { status: "posted", postingMethod: "transaction", transactionId: transaction.id });
  });
}

export async function skipPeriod(ref: PeriodRef) {
  return prisma.$transaction(async (tx) => {
    const { period } = await lockPendingPeriod(tx, ref);
    return finishPeriod(tx, ref, period.id, { status: "skipped" });
  });
}
