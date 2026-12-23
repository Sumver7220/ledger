import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { periodSummary, planInclude, planPeriodEligibilityError, planSummary } from "@/features/plans/server/fixed-plans";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ planId: string; sequence: string }> };
const schema = z.object({ transactionId: z.string().uuid() });

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { planId, sequence: sequenceText } = await params;
  const sequence = Number(sequenceText);
  if (!Number.isInteger(sequence) || sequence < 1) return jsonError(404, "PERIOD_NOT_FOUND", "找不到這一期");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請選擇要連結的支出紀錄");
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT period_id FROM plan_periods WHERE plan_id = ${planId}::uuid AND ledger_id = ${context.ledger.id}::uuid AND sequence = ${sequence} FOR UPDATE`;
    const plan = await tx.plan.findFirst({ where: { id: planId, ledgerId: context.ledger.id }, include: { ...planInclude, periods: { where: { sequence }, include: { transaction: { select: { amount: true } } } } } });
    if (!plan) throw new DomainError("PLAN_NOT_FOUND");
    const period = plan.periods[0];
    if (!period) throw new DomainError("PERIOD_NOT_FOUND");
    const eligibilityError = planPeriodEligibilityError(plan, period);
    if (eligibilityError) throw new DomainError(eligibilityError);
    const transaction = await tx.transaction.findFirst({ where: { id: parsed.data.transactionId, ledgerId: context.ledger.id } });
    if (!transaction || transaction.kind !== "expense") throw new DomainError("LINK_REQUIRES_EXPENSE");
    const alreadyLinked = await tx.planPeriod.findFirst({ where: { transactionId: transaction.id } });
    if (alreadyLinked) throw new DomainError("TRANSACTION_ALREADY_LINKED_TO_PERIOD");
    const updatedPeriod = await tx.planPeriod.update({ where: { id: period.id }, data: { status: "posted", postingMethod: "transaction", transactionId: transaction.id }, include: { transaction: { select: { amount: true } } } });
    const freshPlan = await tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId: context.ledger.id }, include: planInclude });
    const freshTransaction = await tx.transaction.findFirstOrThrow({ where: { id: transaction.id, ledgerId: context.ledger.id }, ...transactionView });
    return { period: periodSummary(updatedPeriod, freshPlan), plan: planSummary(freshPlan), transaction: toTransactionSummary(freshTransaction) };
  });
  return Response.json(result);
});
