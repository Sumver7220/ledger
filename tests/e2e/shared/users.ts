import { createHmac, randomUUID } from "node:crypto";
import { auth } from "../../../src/shared/server/access/auth";
import { query } from "./db";
import { send } from "./transport";

export interface TestUser {
  name: string;
  email: string;
  userId: string;
  ledgerId: string;
  /** `better-auth.session_token=...`，請求時放進 cookie 標頭。 */
  cookie: string;
}

export const TEST_USER_PASSWORD = "ledger-test-password";

export function emailFor(name: string): string {
  return `user-${Buffer.from(name, "utf8").toString("hex")}@test.local`;
}

// 所有測試帳號的密碼相同，雜湊很慢（約 60 ms），每個程序只算一次。
let passwordHash: Promise<string> | undefined;

/** 直接建立 session 並簽好 cookie，結果和登入後拿到的相同，但不用再驗一次密碼。 */
async function createSessionCookie(userId: string): Promise<string> {
  const ctx = await auth.$context;
  const { token } = await ctx.internalAdapter.createSession(userId);
  const signature = createHmac("sha256", ctx.secret).update(token).digest("base64");
  return `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${signature}`)}`;
}

/** 只建立帳號與 session，還沒有帳本（和剛註冊完相同）。 */
export async function createTestAccount(name: string): Promise<Omit<TestUser, "ledgerId">> {
  const email = emailFor(name);
  const ctx = await auth.$context;
  passwordHash ??= ctx.password.hash(TEST_USER_PASSWORD);
  const user = await ctx.internalAdapter.createUser({ email, name, emailVerified: true }, { method: "admin" });
  await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: await passwordHash });
  return { name, email, userId: user.id, cookie: await createSessionCookie(user.id) };
}

// 以 Better Auth 建立帳號與 session、直接寫入一本帳本（前後端 dsl.md 共通約定：使用者與帳本）。
// 需要測登入本身時用 signIn，會真的經過 /api/auth。
export async function createTestUser(baseUrl: string, name: string): Promise<TestUser> {
  const { userId, email, cookie } = await createTestAccount(name);
  const ledgerId = randomUUID();
  await query(
    `INSERT INTO ledgers (ledger_id, owner_user_id, version, created_at, updated_at) VALUES ($1, $2, 1, now(), now())`,
    [ledgerId, userId],
  );
  // Initialize the ledger's default categories and cash source during setup so
  // operation snapshots start from a stable, fully initialized state.
  const initialized = await send(new URL("/api/v1/settings", baseUrl), { headers: { cookie } });
  if (!initialized.ok) throw new Error(`初始化測試帳本失敗（${initialized.status}）：${name}`);
  return { name, email, userId, ledgerId, cookie };
}

export async function signIn(baseUrl: string, email: string, password = TEST_USER_PASSWORD): Promise<string> {
  const response = await send(new URL("/api/auth/sign-in/email", baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ email, password }),
  });
  if (response.status !== 200) throw new Error(`登入失敗（${response.status}）：${email}`);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error(`登入沒有回傳 session cookie：${email}`);
  return cookie;
}
