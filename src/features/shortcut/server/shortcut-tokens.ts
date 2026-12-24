import { createHash, randomBytes } from "node:crypto";
import type { ShortcutToken } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { now } from "@/shared/server/clock";
import { ensureLedgerForUser } from "@/shared/server/access/ledger-context";

// iPhone 捷徑的設定碼：`{網站網址}|{金鑰}`。伺服器只存金鑰的 SHA-256，金鑰只在產生時出現一次。
// 設定碼屬於帳號，只能讀捷徑選單與記帳（/api/v1/shortcut/*），不能讀帳本內容。
export const SHORTCUT_TOKEN_LIMIT = 10;
const SECRET_PREFIX = "lsk_";

const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");

function toShortcutTokenView(token: ShortcutToken) {
  return {
    tokenId: token.id,
    createdAt: token.createdAt.toISOString(),
    lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
  };
}

export async function listShortcutTokens(userId: string) {
  const tokens = await prisma.shortcutToken.findMany({ where: { userId, revokedAt: null }, orderBy: { sequence: "desc" } });
  return tokens.map(toShortcutTokenView);
}

/** 網站對外的網址：捷徑要連回這裡。經過反向代理或通道時以轉送標頭為準。 */
export function publicOrigin(request: Request) {
  const url = new URL(request.url);
  const first = (value: string | null) => value?.split(",")[0]?.trim() || null;
  const host = first(request.headers.get("x-forwarded-host")) ?? request.headers.get("host") ?? url.host;
  const protocol = first(request.headers.get("x-forwarded-proto")) ?? url.protocol.replace(/:$/, "");
  return `${protocol}://${host}`;
}

export async function createShortcutToken(userId: string, origin: string) {
  return prisma.$transaction(async (tx) => {
    // 鎖住使用者列，讓同時按兩次「產生」也不會超過上限。
    await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`;
    const active = await tx.shortcutToken.count({ where: { userId, revokedAt: null } });
    if (active >= SHORTCUT_TOKEN_LIMIT) return { error: "SHORTCUT_TOKEN_LIMIT" as const };
    const secret = `${SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
    const token = await tx.shortcutToken.create({ data: { userId, tokenHash: hashSecret(secret), createdAt: now() } });
    return { token: toShortcutTokenView(token), setupCode: `${origin}|${secret}` };
  });
}

export async function revokeShortcutToken(userId: string, tokenId: string) {
  const { count } = await prisma.shortcutToken.updateMany({ where: { id: tokenId, userId, revokedAt: null }, data: { revokedAt: now() } });
  return count === 1;
}

/**
 * 從 `Authorization: Bearer {金鑰}` 找出設定碼所屬帳號的帳本，並記下最後使用時間。
 * 捷徑誤把整組設定碼當金鑰送來時，取 `|` 之後的部分。
 */
export async function authenticateShortcutRequest(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return null;
  const secret = match[1].slice(match[1].lastIndexOf("|") + 1);
  if (!secret.startsWith(SECRET_PREFIX)) return null;

  const token = await prisma.shortcutToken.findUnique({ where: { tokenHash: hashSecret(secret) } });
  if (!token || token.revokedAt) return null;
  await prisma.shortcutToken.update({ where: { id: token.id }, data: { lastUsedAt: now() } });
  return { userId: token.userId, ledger: await ensureLedgerForUser(token.userId) };
}
