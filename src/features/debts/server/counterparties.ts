import { prisma } from "@/shared/server/db/prisma";
import { sameNameIndexes } from "@/features/debts/domain/same-name-index";
import { debtBoard } from "./debt-board";

/** 所有往來對象與各自還沒結清的金額，依名稱排列；同名的再依加入順序。 */
export async function listCounterparties(ledgerId: string) {
  const [counterparties, board] = await Promise.all([
    prisma.counterparty.findMany({ where: { ledgerId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    debtBoard(ledgerId),
  ]);
  const indexes = sameNameIndexes(counterparties);
  const remainingFor = (items: typeof board.receivable.items, counterpartyId: string) =>
    items.filter((item) => item.counterparty.counterpartyId === counterpartyId).reduce((sum, item) => sum + item.remainingAmount, 0);
  return [...counterparties]
    .sort((a, b) => a.name.localeCompare(b.name, "zh-TW") || (indexes.get(a.id) ?? 1) - (indexes.get(b.id) ?? 1))
    .map((item) => ({
      counterpartyId: item.id,
      name: item.name,
      sameNameIndex: indexes.get(item.id) ?? 1,
      receivableRemaining: remainingFor(board.receivable.items, item.id),
      payableRemaining: remainingFor(board.payable.items, item.id),
      createdAt: item.createdAt.toISOString(),
    }));
}
