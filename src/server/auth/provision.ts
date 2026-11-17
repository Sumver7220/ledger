import { auth } from "./auth";

// 不經 HTTP 直接建帳號：scripts/create-user.ts 與測試帳號都經這裡以 internal adapter 建立。
export async function createCredentialUser(email: string, password: string, name: string) {
  const ctx = await auth.$context;
  if (await ctx.internalAdapter.findUserByEmail(email)) throw new Error(`帳號已存在：${email}`);
  const user = await ctx.internalAdapter.createUser({ email, name, emailVerified: true }, { method: "admin" });
  await ctx.internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await ctx.password.hash(password),
  });
  return user;
}
