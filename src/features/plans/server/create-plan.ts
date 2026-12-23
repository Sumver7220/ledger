import type { Ledger, Prisma } from "@/generated/prisma/client";
import type { PaymentMethodValue } from "@/shared/domain/display-order";
import { DomainError } from "@/shared/domain/errors";
import { addMonths } from "@/shared/domain/month";
import { currentTaipeiMonth } from "@/shared/server/clock";
import { prisma } from "@/shared/server/db/prisma";
import { writeOnce } from "@/shared/server/idempotent-write";
import { distributeInstallmentAmount, isCarriedOverPeriod } from "@/features/plans/domain/installment-financials";
import { normalizeDays } from "@/features/plans/domain/plan-schedule";
import { dueDate, materializeFixedPeriods, monthDate } from "./fixed-plans";
import { datePlanPeriods } from "./plan-dates";
import { planDetail, planDetailInclude } from "./plan-view";

type LedgerDefaults = Pick<Ledger, "id" | "defaultPaymentMethod">;
type PlanInput = { name: string; categoryId: string; paymentSourceId: string; paymentMethod?: PaymentMethodValue };

/** 計畫只能用使用中的支出分類與付款來源。 */
async function checkCategoryAndSource(ledgerId: string, input: PlanInput) {
  const [category, source] = await Promise.all([
    prisma.category.findFirst({ where: { id: input.categoryId, ledgerId, kind: "expense", archivedAt: null } }),
    prisma.paymentSource.findFirst({ where: { id: input.paymentSourceId, ledgerId, archivedAt: null } }),
  ]);
  if (!category) throw new DomainError("CATEGORY_UNAVAILABLE", undefined, "支出分類不可用");
  if (!source) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
}

/** 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。 */
async function createdPlan(tx: Prisma.TransactionClient, ledgerId: string, planId: string) {
  const plan = await tx.plan.findFirstOrThrow({ where: { id: planId, ledgerId }, include: planDetailInclude });
  return { body: JSON.parse(JSON.stringify(planDetail(plan))) as Prisma.InputJsonValue, targetType: "plan", targetId: planId };
}

/** 扣款方式：每月幾號，或一組指定日期（已由早到晚排好）。 */
export type FixedPlanSchedule =
  | { kind: "monthly"; days: number[]; startMonth: string; endMonth?: string }
  | { kind: "dates"; dates: string[] };

export async function createFixedPlan(ledger: LedgerDefaults, input: PlanInput & { plannedAmount: number; active: boolean }, schedule: FixedPlanSchedule, eventKey?: string) {
  await checkCategoryAndSource(ledger.id, input);
  const startMonth = schedule.kind === "dates" ? schedule.dates[0].slice(0, 7) : schedule.startMonth;
  const endMonth = schedule.kind === "monthly" ? schedule.endMonth : undefined;
  const upcoming = addMonths(currentTaipeiMonth(), 3);
  return writeOnce(ledger.id, eventKey, "POST /plans/fixed", input, async (tx) => {
    const created = await tx.plan.create({ data: {
      ledgerId: ledger.id, kind: "fixed", name: input.name, categoryId: input.categoryId, paymentSourceId: input.paymentSourceId,
      paymentMethod: input.paymentMethod ?? ledger.defaultPaymentMethod, status: input.active ? "active" : "paused",
      schedule: schedule.kind, daysOfMonth: schedule.kind === "monthly" ? normalizeDays(schedule.days) : [],
      startMonth: monthDate(startMonth), endMonth: endMonth ? monthDate(endMonth) : null, plannedAmount: input.plannedAmount,
    } });
    if (schedule.kind === "dates") await tx.planPeriod.createMany({ data: datePlanPeriods(created, schedule.dates, 1) });
    else await materializeFixedPeriods(tx, [created], upcoming > startMonth ? upcoming : startMonth);
    return createdPlan(tx, ledger.id, created.id);
  });
}

export type InstallmentPlanInput = PlanInput & {
  totalAmount: number;
  totalPeriods: number;
  startMonth: string;
  dayOfMonth: number;
  periodAmounts?: number[];
  /** 建立前就已經繳過的期數，以及要不要補記那幾期的支出。 */
  carryOver?: { processedPeriods: number; backfillTransactions?: boolean };
};

export async function createInstallmentPlan(ledger: LedgerDefaults, input: InstallmentPlanInput, eventKey?: string) {
  await checkCategoryAndSource(ledger.id, input);
  const ledgerId = ledger.id;
  const paymentMethod = input.paymentMethod ?? ledger.defaultPaymentMethod;
  const amounts = input.periodAmounts ?? distributeInstallmentAmount(input.totalAmount, input.totalPeriods);
  return writeOnce(ledgerId, eventKey, "POST /plans/installments", input, async (tx) => {
    const created = await tx.plan.create({ data: {
      ledgerId, kind: "installment", name: input.name, categoryId: input.categoryId, paymentSourceId: input.paymentSourceId,
      paymentMethod, status: "active", daysOfMonth: [input.dayOfMonth],
      startMonth: monthDate(input.startMonth), endMonth: null,
      totalAmount: input.totalAmount, totalPeriods: input.totalPeriods,
    } });
    const periodRows = amounts.map((plannedAmount, index) => {
      const month = addMonths(input.startMonth, index);
      const sequence = index + 1;
      const carriedOver = isCarriedOverPeriod(sequence, input.carryOver?.processedPeriods ?? 0, input.carryOver?.backfillTransactions ?? false);
      return {
        ledgerId,
        planId: created.id,
        sequence,
        periodMonth: monthDate(month),
        dueDate: dueDate(month, input.dayOfMonth).date,
        plannedAmount,
        status: carriedOver ? "posted" as const : "pending" as const,
        postingMethod: carriedOver ? "carried_over" as const : undefined,
      };
    });
    if (input.carryOver?.backfillTransactions && input.carryOver.processedPeriods > 0) {
      for (const period of periodRows) {
        const backfill = period.sequence <= input.carryOver.processedPeriods;
        const transaction = backfill ? await tx.transaction.create({ data: {
          ledgerId,
          kind: "expense",
          transactionDate: period.dueDate,
          title: created.name,
          categoryId: input.categoryId,
          paymentSourceId: input.paymentSourceId,
          paymentMethod: paymentMethod ?? "cash",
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
    return createdPlan(tx, ledgerId, created.id);
  });
}
