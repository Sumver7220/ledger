import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { prisma } from "@/shared/server/db/prisma";
import { isTestMode } from "@/shared/server/db/database-url";
import { claimInvite, isInviteUsable, normalizeInviteCode, recordInviteUser } from "./invites";

const inviteInvalid = () => APIError.from("BAD_REQUEST", { code: "INVITE_INVALID", message: "邀請碼不正確或已失效。" });

// Email／密碼登入與資料庫 session。註冊必須帶有效邀請碼（同資料夾的 invites.ts）；
// scripts/create-user.ts 與測試帳號不經 HTTP 建立，不受邀請碼限制。
export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  rateLimit: { enabled: !isTestMode() },
  emailAndPassword: {
    enabled: true,
  },
  // 預設 7 天沒開就要重新登入；改成一年，每天用到時延長，實際上等於不過期（瀏覽器 cookie 最多約 400 天）。
  session: {
    expiresIn: 60 * 60 * 24 * 365,
    updateAge: 60 * 60 * 24,
  },
  hooks: {
    // 先擋沒有有效邀請碼的註冊，避免沒邀請碼的人藉「已註冊」回應查出別人的電子郵件。
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-up/email" && !(await isInviteUsable(ctx.body?.inviteCode))) throw inviteInvalid();
    }),
  },
  databaseHooks: {
    user: {
      create: {
        // 經 HTTP 建立的使用者都要搶下一組邀請碼；搶不到（剛被別人用掉）就不建立。
        before: async (_user, context) => {
          if (!context) return;
          if (!(await claimInvite(context.body?.inviteCode))) throw inviteInvalid();
        },
        after: async (user, context) => {
          const code = context ? normalizeInviteCode(context.body?.inviteCode) : null;
          if (code) await recordInviteUser(code, user.id);
        },
      },
    },
  },
});
