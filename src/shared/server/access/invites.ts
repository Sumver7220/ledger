import { prisma } from "@/shared/server/db/prisma";
import { now } from "@/shared/server/clock";
import { generateInviteCode, normalizeInviteCode } from "@/shared/domain/invite-code";

export { normalizeInviteCode };

// 每個帳號同時只有一組有效邀請，產生新的會作廢舊的；註冊成功即用掉，7 天後過期。
const INVITE_TTL_DAYS = 7;

const usableWhere = (code: string) => ({ code, usedAt: null, revokedAt: null, expiresAt: { gt: now() } });

export async function isInviteUsable(raw: unknown): Promise<boolean> {
  const code = normalizeInviteCode(raw);
  if (!code) return false;
  return (await prisma.invite.count({ where: usableWhere(code) })) > 0;
}

/** 原子地搶下邀請碼：同一組碼同時被兩個人用，只有一個會成功。 */
export async function claimInvite(raw: unknown): Promise<string | null> {
  const code = normalizeInviteCode(raw);
  if (!code) return null;
  const { count } = await prisma.invite.updateMany({ where: usableWhere(code), data: { usedAt: now() } });
  return count === 1 ? code : null;
}

export async function recordInviteUser(code: string, userId: string): Promise<void> {
  await prisma.invite.updateMany({ where: { code, usedByUserId: null }, data: { usedByUserId: userId } });
}

export type InviteView =
  | { status: "none" }
  | { status: "active"; code: string; createdAt: string; expiresAt: string }
  | { status: "expired"; code: string; expiresAt: string }
  | { status: "used"; code: string; usedAt: string; usedByEmail: string | null };

/** 設定頁顯示的「目前邀請」：最近產生的那一組；已作廢就當作沒有。 */
export async function getCurrentInvite(userId: string): Promise<InviteView> {
  const invite = await prisma.invite.findFirst({
    where: { createdByUserId: userId },
    orderBy: { sequence: "desc" },
    include: { usedBy: { select: { email: true } } },
  });
  if (!invite || invite.revokedAt) return { status: "none" };
  if (invite.usedAt) return { status: "used", code: invite.code, usedAt: invite.usedAt.toISOString(), usedByEmail: invite.usedBy?.email ?? null };
  if (invite.expiresAt <= now()) return { status: "expired", code: invite.code, expiresAt: invite.expiresAt.toISOString() };
  return { status: "active", code: invite.code, createdAt: invite.createdAt.toISOString(), expiresAt: invite.expiresAt.toISOString() };
}

/** 作廢這個帳號所有還沒用掉的邀請，再產生一組新的。 */
export async function createInvite(userId: string): Promise<InviteView> {
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$transaction(async (tx) => {
        // 鎖住使用者列，讓同一帳號同時按兩次「產生」也只留下一組有效邀請。
        await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`;
        const createdAt = now();
        await tx.invite.updateMany({ where: { createdByUserId: userId, usedAt: null, revokedAt: null }, data: { revokedAt: createdAt } });
        await tx.invite.create({ data: {
          code: generateInviteCode(),
          createdByUserId: userId,
          createdAt,
          expiresAt: new Date(createdAt.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
        } });
      });
      return getCurrentInvite(userId);
    } catch (error) {
      // 碼剛好撞到既有的（unique 衝突）時換一組再試。
      if ((error as { code?: string }).code !== "P2002" || attempt >= 5) throw error;
    }
  }
}

export async function revokeInvite(userId: string): Promise<InviteView> {
  await prisma.invite.updateMany({ where: { createdByUserId: userId, usedAt: null, revokedAt: null }, data: { revokedAt: now() } });
  return getCurrentInvite(userId);
}
