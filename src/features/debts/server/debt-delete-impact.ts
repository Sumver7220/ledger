import { prisma } from "@/shared/server/db/prisma";

export async function readDebtDeleteImpact(ledgerId: string, debtId: string) {
  const debt = await prisma.debt.findFirst({
    where: { id: debtId, ledgerId },
    include: { settlements: true, allocations: true },
  });
  if (!debt) return null;
  const blocked = debt.settlements.length > 0 || debt.allocations.some((item) => item.offsetAmount > 0);
  const blockingReasons = blocked
    ? [{ code: "DEBT_DELETE_BLOCKED_BY_SETTLEMENTS", message: "已有結清紀錄，不可刪除" }]
    : [];
  return { targetType: "debt" as const, targetId: debt.id, action: "delete" as const, blocked, blockingReasons, effects: [] };
}
