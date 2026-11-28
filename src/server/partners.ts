import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/domain/errors";
import { generateInviteCode, normalizeInviteCode } from "@/domain/invite-code";
import { now } from "@/server/clock";
import { prisma } from "@/server/db/prisma";
import { ensureLedgerForUser } from "@/server/ledger-context";
import { detachTripsBetween } from "@/server/trips/service";

// 互相查看帳本：兩個帳號以配對邀請碼配對後，可以唯讀查看對方的帳本。
// 配對邀請碼與註冊邀請（auth/invites.ts）是兩套，互不通用。
export const PARTNER_INVITE_TTL_HOURS = 24;

type Tx = Prisma.TransactionClient;

export type PartnerStatus = {
  partner: { name: string; email: string; ledgerId: string; pairedAt: string } | null;
  invite: { code: string; createdAt: string; expiresAt: string } | null;
};

const activePairWhere = (userId: string) => ({ unpairedAt: null, OR: [{ userAId: userId }, { userBId: userId }] });
const usableInviteWhere = () => ({ usedAt: null, revokedAt: null, expiresAt: { gt: now() } });

async function findActivePair(client: Tx | typeof prisma, userId: string) {
  return client.partnerPair.findFirst({ where: activePairWhere(userId) });
}

/** 目前配對對象的使用者識別；沒有配對時為 null。 */
export async function findPartnerUserId(userId: string): Promise<string | null> {
  const pair = await findActivePair(prisma, userId);
  if (!pair) return null;
  return pair.userAId === userId ? pair.userBId : pair.userAId;
}

export async function getPartnerStatus(userId: string): Promise<PartnerStatus> {
  const pair = await findActivePair(prisma, userId);
  if (pair) {
    const partnerId = pair.userAId === userId ? pair.userBId : pair.userAId;
    const [user, ledger] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: partnerId }, select: { name: true, email: true } }),
      ensureLedgerForUser(partnerId),
    ]);
    return { partner: { name: user.name, email: user.email, ledgerId: ledger.id, pairedAt: pair.pairedAt.toISOString() }, invite: null };
  }
  const invite = await prisma.partnerInvite.findFirst({
    where: { createdByUserId: userId, ...usableInviteWhere() },
    orderBy: { sequence: "desc" },
  });
  return {
    partner: null,
    invite: invite ? { code: invite.code, createdAt: invite.createdAt.toISOString(), expiresAt: invite.expiresAt.toISOString() } : null,
  };
}

export type PartnerView = {
  partner: { name: string; ledgerId: string } | null;
  /** 沒有配對時，最近一次解除配對的對象名稱；查看中被解除時用來說明。 */
  formerPartnerName: string | null;
};

/** 版面需要的互相查看資訊：導覽的切換入口與唯讀提示。 */
export async function getPartnerView(userId: string): Promise<PartnerView> {
  const partnerId = await findPartnerUserId(userId);
  if (partnerId) {
    const [user, ledger] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: partnerId }, select: { name: true } }),
      ensureLedgerForUser(partnerId),
    ]);
    return { partner: { name: user.name, ledgerId: ledger.id }, formerPartnerName: null };
  }
  const former = await prisma.partnerPair.findFirst({
    where: { unpairedAt: { not: null }, OR: [{ userAId: userId }, { userBId: userId }] },
    orderBy: { unpairedAt: "desc" },
    include: { userA: { select: { id: true, name: true } }, userB: { select: { id: true, name: true } } },
  });
  return { partner: null, formerPartnerName: former ? (former.userA.id === userId ? former.userB.name : former.userA.name) : null };
}

/** 鎖住使用者列；多人時依識別排序，避免兩個配對請求互相等待。 */
async function lockUsers(tx: Tx, userIds: string[]) {
  for (const id of [...new Set(userIds)].sort()) await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${id} FOR UPDATE`;
}

/** 作廢自己還沒用掉的配對邀請碼，再產生一組 24 小時後到期的新邀請碼。已配對時不能產生。 */
export async function createPartnerInvite(userId: string): Promise<PartnerStatus> {
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$transaction(async (tx) => {
        await lockUsers(tx, [userId]);
        if (await findActivePair(tx, userId)) throw new DomainError("PARTNER_ALREADY_PAIRED");
        const createdAt = now();
        await tx.partnerInvite.updateMany({ where: { createdByUserId: userId, usedAt: null, revokedAt: null }, data: { revokedAt: createdAt } });
        await tx.partnerInvite.create({ data: {
          code: generateInviteCode(),
          createdByUserId: userId,
          createdAt,
          expiresAt: new Date(createdAt.getTime() + PARTNER_INVITE_TTL_HOURS * 60 * 60 * 1000),
        } });
      });
      return getPartnerStatus(userId);
    } catch (error) {
      // 碼剛好撞到既有的（unique 衝突）時換一組再試。
      if ((error as { code?: string }).code !== "P2002" || attempt >= 5) throw error;
    }
  }
}

export async function revokePartnerInvite(userId: string): Promise<PartnerStatus> {
  await prisma.partnerInvite.updateMany({ where: { createdByUserId: userId, usedAt: null, revokedAt: null }, data: { revokedAt: now() } });
  return getPartnerStatus(userId);
}

/** 以對方的配對邀請碼配對。邀請碼即失效，雙方其他還沒用掉的配對邀請碼一併作廢。 */
export async function acceptPartnerInvite(userId: string, raw: unknown): Promise<PartnerStatus> {
  const code = normalizeInviteCode(raw);
  if (!code) throw new DomainError("PARTNER_CODE_INVALID");
  const found = await prisma.partnerInvite.findUnique({ where: { code } });
  if (!found) throw new DomainError("PARTNER_CODE_INVALID");
  const ownerId = found.createdByUserId;
  await prisma.$transaction(async (tx) => {
    await lockUsers(tx, [userId, ownerId]);
    const invite = await tx.partnerInvite.findFirst({ where: { id: found.id, ...usableInviteWhere() } });
    if (!invite) throw new DomainError("PARTNER_CODE_INVALID");
    if (ownerId === userId) throw new DomainError("PARTNER_CODE_SELF");
    if (await findActivePair(tx, userId) || await findActivePair(tx, ownerId)) throw new DomainError("PARTNER_ALREADY_PAIRED");
    const at = now();
    await tx.partnerInvite.update({ where: { id: invite.id }, data: { usedAt: at, usedByUserId: userId } });
    await tx.partnerInvite.updateMany({
      where: { createdByUserId: { in: [userId, ownerId] }, usedAt: null, revokedAt: null },
      data: { revokedAt: at },
    });
    const [userAId, userBId] = [userId, ownerId].sort();
    await tx.partnerPair.create({ data: { userAId, userBId, pairedAt: at } });
  });
  return getPartnerStatus(userId);
}

/** 任一方都可以解除；解除後雙方都看不到對方的帳本。 */
export async function unpairPartner(userId: string): Promise<PartnerStatus> {
  await prisma.$transaction(async (tx) => {
    const pair = await findActivePair(tx, userId);
    if (!pair) throw new DomainError("PARTNER_NOT_PAIRED");
    await tx.partnerPair.update({ where: { id: pair.id }, data: { unpairedAt: now() } });
    // 兩人共同的旅行：同行的人自動退出，未結清的往來留在兩邊帳本。
    await detachTripsBetween(tx, [pair.userAId, pair.userBId]);
  });
  return getPartnerStatus(userId);
}
