import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { debtBoard } from "@/features/debts/server/debt-board";
import { sameNameIndexes } from "@/features/debts/domain/same-name-index";

export const GET = withLedger(async (request, context) => {
  const [counterparties, board] = await Promise.all([
    prisma.counterparty.findMany({ where: { ledgerId: context.ledger.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    debtBoard(context.ledger.id),
  ]);
  const indexes = sameNameIndexes(counterparties);
  const remainingFor = (items: typeof board.receivable.items, counterpartyId: string) =>
    items.filter((item) => item.counterparty.counterpartyId === counterpartyId).reduce((sum, item) => sum + item.remainingAmount, 0);
  const items = [...counterparties]
    .sort((a, b) => a.name.localeCompare(b.name, "zh-TW") || (indexes.get(a.id) ?? 1) - (indexes.get(b.id) ?? 1))
    .map((item) => ({
      counterpartyId: item.id,
      name: item.name,
      sameNameIndex: indexes.get(item.id) ?? 1,
      receivableRemaining: remainingFor(board.receivable.items, item.id),
      payableRemaining: remainingFor(board.payable.items, item.id),
      createdAt: item.createdAt.toISOString(),
    }));
  return Response.json({ items });
});
