import { prisma } from "@/server/db/prisma";
import { debtBoard } from "@/server/debt-board";
import type { Prisma } from "@/generated/prisma/client";

export async function debtDetail(ledgerId: string, debtId: string, client: Prisma.TransactionClient = prisma) {
  const board = await debtBoard(ledgerId, client);
  const debt = await client.debt.findFirst({
    where: { id: debtId, ledgerId },
    include: {
      settlements: { orderBy: [{ settledOn: "asc" }, { createdAt: "asc" }] },
      allocations: { include: { refund: true } },
    },
  });
  if (!debt) return null;
  const summary = [...board.receivable.items, ...board.payable.items].find((item) => item.debtId === debt.id);
  if (!summary) return null;
  return {
    ...summary,
    createdAt: debt.createdAt.toISOString(),
    updatedAt: debt.updatedAt.toISOString(),
    settlements: debt.settlements.map((item) => ({ settlementId: item.id, debtId: item.debtId, settledOn: item.settledOn.toISOString().slice(0, 10), amount: item.amount, channel: item.createdVia, createdAt: item.createdAt.toISOString(), updatedAt: item.updatedAt.toISOString() })),
    refundOffsets: debt.allocations.filter((item) => item.offsetAmount > 0).map((item) => ({ refundId: item.refundId, transactionId: item.refund.transactionId, refundDate: item.refund.refundDate.toISOString().slice(0, 10), amount: item.offsetAmount })),
  };
}
