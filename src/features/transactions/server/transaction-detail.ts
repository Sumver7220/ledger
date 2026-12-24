import { prisma } from "@/shared/server/db/prisma";
import { toTransactionSummary, transactionView } from "./transaction-view";
import { ledgerSameNameIndexes } from "@/features/debts/server/same-name-indexes";

export async function readTransactionDetail(ledgerId: string, transactionId: string) {
  const [transaction, sameNameIndexes] = await Promise.all([
    prisma.transaction.findFirst({ where: { id: transactionId, ledgerId }, ...transactionView }),
    ledgerSameNameIndexes(ledgerId),
  ]);
  if (transaction) return { transaction: toTransactionSummary(transaction, sameNameIndexes) } as const;

  const existsElsewhere = await prisma.transaction.findFirst({ where: { id: transactionId }, select: { id: true } });
  return existsElsewhere ? { error: "ACCESS_DENIED" as const } : { error: "RECORD_NOT_FOUND" as const };
}
