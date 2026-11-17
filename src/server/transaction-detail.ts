import { prisma } from "@/server/db/prisma";
import { toTransactionSummary, transactionView } from "@/server/transaction-view";
import { ledgerSameNameIndexes } from "@/server/same-name-indexes";

export async function readTransactionDetail(ledgerId: string, transactionId: string) {
  const transaction = await prisma.transaction.findFirst({
    where: { id: transactionId, ledgerId },
    ...transactionView,
  });
  if (transaction) return { transaction: toTransactionSummary(transaction, await ledgerSameNameIndexes(ledgerId)) } as const;

  const existsElsewhere = await prisma.transaction.findFirst({ where: { id: transactionId }, select: { id: true } });
  return existsElsewhere ? { error: "ACCESS_DENIED" as const } : { error: "RECORD_NOT_FOUND" as const };
}
