import { randomUUID } from "node:crypto";
import { createCredentialUser } from "../../../src/server/auth/provision";
import { query } from "./db";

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

// 以 Better Auth 建立帳號、直接寫入一本帳本，再經 /api/auth 登入取得 session（前後端 dsl.md 共通約定：使用者與帳本）。
export async function createTestUser(baseUrl: string, name: string): Promise<TestUser> {
  const email = emailFor(name);
  const user = await createCredentialUser(email, TEST_USER_PASSWORD, name);
  const ledgerId = randomUUID();
  await query(
    `INSERT INTO ledgers (ledger_id, owner_user_id, version, created_at, updated_at) VALUES ($1, $2, 1, now(), now())`,
    [ledgerId, user.id],
  );
  const cookie = await signIn(baseUrl, email);
  // Initialize the ledger's default categories and cash source during setup so
  // operation snapshots start from a stable, fully initialized state.
  const initialized = await fetch(new URL("/api/v1/settings", baseUrl), { headers: { cookie } });
  if (!initialized.ok) throw new Error(`初始化測試帳本失敗（${initialized.status}）：${name}`);
  return { name, email, userId: user.id, ledgerId, cookie };
}

export async function signIn(baseUrl: string, email: string, password = TEST_USER_PASSWORD): Promise<string> {
  const response = await fetch(new URL("/api/auth/sign-in/email", baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ email, password }),
  });
  if (response.status !== 200) throw new Error(`登入失敗（${response.status}）：${email}`);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error(`登入沒有回傳 session cookie：${email}`);
  return cookie;
}
