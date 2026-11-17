import { prisma } from "@/server/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { debtBalance } from "@/domain/debt-balance";
import { ledgerSameNameIndexes } from "@/server/same-name-indexes";
import { now } from "@/server/clock";

type DebtBoard = Awaited<ReturnType<typeof debtBoard>>;

export function filterDebtBoard(
  board: DebtBoard,
  filters: { counterpartyId?: string | null; status?: "open" | "settled" | "all" },
): DebtBoard {
  const matches = (item: DebtBoard["receivable"]["items"][number]) =>
    (!filters.counterpartyId || item.counterparty.counterpartyId === filters.counterpartyId) &&
    (!filters.status || filters.status === "all" || item.status === filters.status);
  const receivableItems = board.receivable.items.filter(matches);
  const payableItems = board.payable.items.filter(matches);
  return {
    ...board,
    receivable: { total: receivableItems.reduce((sum, item) => sum + item.remainingAmount, 0), items: receivableItems },
    payable: { total: payableItems.reduce((sum, item) => sum + item.remainingAmount, 0), items: payableItems },
  };
}

export async function debtBoard(ledgerId: string, client: Prisma.TransactionClient = prisma) {
  const debts = await client.debt.findMany({
    where: { ledgerId, direction: { in: ["lent", "borrowed", "advanced", "paid_by_other", "refund_payable"] } },
    include: { counterparty: true, settlements: true, allocations: true },
    orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }],
  });
  const indexes = await ledgerSameNameIndexes(ledgerId, client);
  const items = debts.map((debt) => {
    const sameNameIndex = indexes.get(debt.counterpartyId) ?? 1;
    const { settledAmount, refundOffsetAmount, remainingAmount } = debtBalance(debt.originalAmount, debt.settlements, debt.allocations);
    const today = now();
    const todayDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    const overdue = Boolean(debt.dueOn && remainingAmount > 0 && debt.dueOn < todayDate);
    return {
      debtId: debt.id, counterparty: { counterpartyId: debt.counterpartyId, name: debt.counterparty.name, sameNameIndex },
      direction: debt.direction, side: debt.direction === "lent" || debt.direction === "advanced" ? "receivable" : "payable",
      managedBy: debt.direction === "lent" || debt.direction === "borrowed" ? "manual" : debt.direction === "advanced" ? "split_payment" : debt.direction === "paid_by_other" ? "paid_by_other" : "refund_overpaid", originalAmount: debt.originalAmount, settledAmount, refundOffsetAmount, remainingAmount,
      status: remainingAmount === 0 ? "settled" : overdue ? "overdue" : "open",
      occurredOn: debt.occurredOn.toISOString().slice(0, 10), dueOn: debt.dueOn?.toISOString().slice(0, 10) ?? null,
      overdue, description: debt.description, sourceTransactionId: debt.sourceTransactionId, sourceRefundId: debt.sourceRefundId, version: debt.version,
      settlements: debt.settlements.map((item) => ({ settlementId: item.id, debtId: debt.id, settledOn: item.settledOn.toISOString().slice(0, 10), amount: item.amount, channel: item.createdVia, createdAt: item.createdAt.toISOString() })),
    };
  });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(now());
  const receivable = items.filter((item) => item.side === "receivable");
  const payable = items.filter((item) => item.side === "payable");
  return { asOf: today, receivable: { total: receivable.reduce((s, x) => s + x.remainingAmount, 0), items: receivable }, payable: { total: payable.reduce((s, x) => s + x.remainingAmount, 0), items: payable } };
}
