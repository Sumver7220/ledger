import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/db/prisma";

export const transactionDeleteImpactInclude = {
  refunds: true,
  sourcedDebts: { include: { settlements: true, allocations: true } },
  planPeriods: { orderBy: { periodMonth: "asc" } },
  statementRows: { orderBy: { rowNumber: "asc" } },
} satisfies Prisma.TransactionInclude;

export type TransactionDeleteImpactTarget = Prisma.TransactionGetPayload<{ include: typeof transactionDeleteImpactInclude }>;

export function transactionDeleteBlockingReasons(transaction: TransactionDeleteImpactTarget) {
  const blockingReasons: Array<{ code: "HAS_REFUNDS" | "RELATED_DEBT_HAS_SETTLEMENTS"; message: string }> = [];
  if (transaction.refunds.length) blockingReasons.push({ code: "HAS_REFUNDS", message: "已有退款，請先處理退款" });
  if (transaction.sourcedDebts.some((debt) => debt.settlements.length > 0 || debt.allocations.some((allocation) => allocation.offsetAmount > 0))) {
    blockingReasons.push({ code: "RELATED_DEBT_HAS_SETTLEMENTS", message: "往來已有結清紀錄" });
  }
  return blockingReasons;
}

export function transactionDeleteEffects(transaction: TransactionDeleteImpactTarget) {
  return [
    ...transaction.planPeriods.map((period) => {
      const [year, month] = period.periodMonth.toISOString().slice(0, 7).split("-");
      return { type: "plan_period", periodId: period.id, message: `${year} 年 ${Number(month)} 月那一期會回到待處理` };
    }),
    ...transaction.statementRows.map((row) => ({ type: "statement_row", rowId: row.id, message: `帳單「${row.description}」這一列會回到待處理` })),
    ...transaction.refunds.map((refund) => ({ type: "refund", refundId: refund.id, message: `退款 ${refund.refundDate.toISOString().slice(0, 10)} ${refund.amount}` })),
    ...transaction.sourcedDebts.map((debt) => ({ type: "debt", debtId: debt.id, message: `刪除後會一併移除「${debt.description ?? transaction.title}」的往來` })),
  ];
}

export async function readTransactionDeleteImpact(ledgerId: string, transactionId: string) {
  const transaction = await prisma.transaction.findFirst({ where: { id: transactionId, ledgerId }, include: transactionDeleteImpactInclude });
  if (!transaction) return null;
  const blockingReasons = transactionDeleteBlockingReasons(transaction);
  return {
    targetType: "transaction" as const,
    targetId: transaction.id,
    action: "delete" as const,
    blocked: blockingReasons.length > 0,
    blockingReasons,
    effects: transactionDeleteEffects(transaction),
  };
}
