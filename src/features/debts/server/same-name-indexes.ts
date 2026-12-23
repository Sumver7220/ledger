import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { sameNameIndexes } from "@/features/debts/domain/same-name-index";

// 整本帳本的同名序號；序號要看所有對象才算得出來，不能只看這次查到的往來。
export async function ledgerSameNameIndexes(ledgerId: string, client: Prisma.TransactionClient = prisma) {
  const counterparties = await client.counterparty.findMany({ where: { ledgerId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, name: true } });
  return sameNameIndexes(counterparties);
}
