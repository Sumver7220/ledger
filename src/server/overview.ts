import { prisma } from "@/server/db/prisma";
import { monthRange } from "@/server/ledger-context";
import { toTransactionSummary, transactionView } from "@/server/transaction-view";
import { getBudgetStatus } from "@/server/budget-status";
import { debtBoard } from "@/server/debt-board";
import { ledgerTotals } from "@/domain/ledger-totals";
import { now } from "@/server/clock";
import { getMonthlyCommitment } from "@/server/monthly-commitment";

function currentTaipeiMonth() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(now());
}

/** excludeDebts：查看對方帳本時不含往來款（到期往來為空、待收回與待歸還為 0）。 */
export async function getOverview(ledgerId: string, month: string, { excludeDebts = false }: { excludeDebts?: boolean } = {}) {
  const range = monthRange(month);
  if (!range) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(now());
  const dueThrough = new Date(`${today}T00:00:00.000Z`);
  dueThrough.setUTCDate(dueThrough.getUTCDate() + 7);
  const dueThroughText = dueThrough.toISOString().slice(0, 10);

  const [transactions, refundsInMonth, budgetStatus, debts, fixedPeriods, installmentPeriods, reviewCounts, monthPending, commitment] = await Promise.all([
    prisma.transaction.findMany({ where: { ledgerId, transactionDate: { gte: range.start, lt: range.end }, kind: { in: ["income", "expense", "split_payment", "paid_by_other"] } }, ...transactionView, orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }] }),
    prisma.refund.findMany({ where: { ledgerId, refundDate: { gte: range.start, lt: range.end }, transaction: { kind: { in: ["expense", "split_payment"] } } }, select: { selfAmount: true } }),
    getBudgetStatus(ledgerId, month),
    debtBoard(ledgerId),
    prisma.planPeriod.findMany({
      where: { ledgerId, status: "pending", dueDate: { lte: dueThrough }, plan: { kind: "fixed", status: "active" } },
      include: { plan: { select: { id: true, name: true, kind: true } } }, orderBy: [{ dueDate: "asc" }, { sequence: "asc" }],
    }),
    prisma.planPeriod.findMany({
      where: { ledgerId, status: "pending", dueDate: { lte: dueThrough }, plan: { kind: "installment", status: "active" } },
      include: { plan: { select: { id: true, name: true, kind: true } } }, orderBy: [{ dueDate: "asc" }, { sequence: "asc" }],
    }),
    prisma.statementImportRow.groupBy({
      by: ["status"], where: { ledgerId, status: { in: ["suspected_match", "pending", "refund_pending"] } }, _count: { _all: true },
    }),
    prisma.planPeriod.aggregate({
      where: { ledgerId, status: "pending", dueDate: { gte: range.start, lt: range.end }, plan: { status: "active" } },
      _sum: { plannedAmount: true },
    }),
    getMonthlyCommitment(ledgerId, month),
  ]);

  const summaries = transactions.map((transaction) => toTransactionSummary(transaction));
  const income = summaries.filter((item) => item.kind === "income").reduce((sum, item) => sum + item.amount, 0);
  const expenses = summaries.filter((item) => item.kind === "expense" || item.kind === "split_payment" || item.kind === "paid_by_other");
  const grossExpense = expenses.reduce((sum, item) => sum + item.amount, 0);
  const refunds = refundsInMonth.reduce((sum, refund) => sum + refund.selfAmount, 0);
  const totals = ledgerTotals({ income, grossExpense, refunds });
  const dueDebts = excludeDebts ? [] : [...debts.receivable.items, ...debts.payable.items].filter((debt) => debt.remainingAmount > 0 && debt.dueOn && debt.dueOn <= dueThroughText);
  const countFor = (status: string) => reviewCounts.find((row) => row.status === status)?._count._all ?? 0;
  return {
    month, isCurrentMonth: month === currentTaipeiMonth(),
    totals,
    budget: { totalBudget: budgetStatus?.total.budgetAmount ?? null, remaining: budgetStatus?.total.remaining ?? null },
    commitment,
    actionItems: {
      windowDays: 7,
      monthPendingTotal: monthPending._sum.plannedAmount ?? 0,
      fixedPeriods: fixedPeriods.map((period) => ({ planId: period.plan.id, planName: period.plan.name, planKind: period.plan.kind, sequence: period.sequence, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), plannedAmount: period.plannedAmount, status: period.status })),
      installmentPeriods: installmentPeriods.map((period) => ({ planId: period.plan.id, planName: period.plan.name, planKind: period.plan.kind, sequence: period.sequence, periodMonth: period.periodMonth.toISOString().slice(0, 7), dueDate: period.dueDate.toISOString().slice(0, 10), plannedAmount: period.plannedAmount, status: period.status })),
      statementRowsToReview: { suspectedMatch: countFor("suspected_match"), pending: countFor("pending"), refundPending: countFor("refund_pending") },
      dueDebts,
    },
    debtSummary: { asOf: debts.asOf, receivableTotal: excludeDebts ? 0 : debts.receivable.total, payableTotal: excludeDebts ? 0 : debts.payable.total },
    recentTransactions: summaries.slice(0, 5),
    drillDowns: { expense: { month, recordType: "expense" }, income: { month, recordType: "income" } },
  };
}
