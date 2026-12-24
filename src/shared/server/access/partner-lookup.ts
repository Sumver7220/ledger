import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";

// 「這個人和誰互相查看」：決定能不能看某本帳本、旅行能邀請誰都要用到，所以放在共用。
// 配對、邀請與解除在 features/partners。
const activePairWhere = (userId: string) => ({ unpairedAt: null, OR: [{ userAId: userId }, { userBId: userId }] });

export async function findActivePair(client: Prisma.TransactionClient | typeof prisma, userId: string) {
  return client.partnerPair.findFirst({ where: activePairWhere(userId) });
}

/** 目前配對對象的使用者識別；沒有配對時為 null。 */
export async function findPartnerUserId(userId: string): Promise<string | null> {
  const pair = await findActivePair(prisma, userId);
  if (!pair) return null;
  return pair.userAId === userId ? pair.userBId : pair.userAId;
}
