// 權威 DSL：specs/truth/features/frontend/設定/dsl.md（邀請）
import { expect, type Browser } from "@playwright/test";
import { apiRequestAt } from "../../shared/http";
import { emailFor, TEST_USER_PASSWORD } from "../../shared/users";
import { Given, Then, When } from "../support/fixtures";
import type { FrontendWorld } from "../support/world";

type Invite = { status: string; code?: string };

const codes = (world: FrontendWorld) => (world.memo.inviteCodes ??= {}) as Record<string, string>;

/** 該使用者記下的邀請碼（由「已產生邀請」或畫面上看到的碼寫入）。 */
export function inviteCodeOf(world: FrontendWorld, userName: string): string {
  const code = codes(world)[userName];
  if (!code) throw new Error(`「${userName}」還沒有產生邀請`);
  return code;
}

export async function currentInvite(world: FrontendWorld, userName: string): Promise<Invite> {
  const user = await world.user(userName);
  const response = await apiRequestAt<Invite>(world.baseUrl, "GET", "/invite", { cookie: user.cookie });
  return response.body as Invite;
}

Given('{string} 已產生邀請', async ({ world }: { world: FrontendWorld }, userName: string) => {
  const user = await world.user(userName);
  const response = await apiRequestAt<Invite>(world.baseUrl, "POST", "/invite", { cookie: user.cookie });
  expect(response.status).toBe(201);
  codes(world)[userName] = (response.body as Invite).code!;
});

Given('{string} 的邀請已被 {string} 用來註冊', async ({ world }: { world: FrontendWorld }, inviterName: string, userName: string) => {
  const response = await fetch(new URL("/api/auth/sign-up/email", world.baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json", origin: world.baseUrl },
    body: JSON.stringify({ name: userName, email: emailFor(userName), password: TEST_USER_PASSWORD, inviteCode: inviteCodeOf(world, inviterName) }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
});

When('{string} 作廢邀請', async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  const panel = page.getByRole("region", { name: "邀請" });
  await panel.getByRole("button", { name: "作廢", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "作廢", exact: true }).click();
  await expect(dialog).toBeHidden();
});

const invitePanel = (world: FrontendWorld) => world.page.getByRole("region", { name: "邀請" });
const shownCode = async (world: FrontendWorld) => {
  const code = invitePanel(world).locator(".invite-copy-value").first();
  await expect(code).toHaveText(/^[A-Z2-9]{6}$/);
  return (await code.textContent())!;
};

Then('邀請區塊顯示邀請碼與邀請連結', async ({ world }: { world: FrontendWorld }) => {
  const code = await shownCode(world);
  await expect(invitePanel(world).locator(".invite-copy-value").nth(1)).toHaveText(`${world.baseUrl}/sign-up?invite=${code}`);
  codes(world)[world.currentUserName!] = code;
});

Then('邀請區塊顯示新的邀請碼', async ({ world }: { world: FrontendWorld }) => {
  const previous = inviteCodeOf(world, world.currentUserName!);
  await expect(invitePanel(world).locator(".invite-copy-value").first()).not.toHaveText(previous);
  await shownCode(world);
});

Then('{string} 原本的邀請連結已失效', async ({ world, browser }: { world: FrontendWorld; browser: Browser }, userName: string) => {
  const context = await browser.newContext({ baseURL: world.baseUrl });
  try {
    const page = await context.newPage();
    await page.goto(`/sign-up?invite=${inviteCodeOf(world, userName)}`);
    await expect(page.getByText("這個邀請連結已失效，請向邀請你的人要一組新的。")).toBeVisible();
  } finally {
    await context.close();
  }
});

Then('邀請區塊可以產生新的邀請', async ({ world }: { world: FrontendWorld }) => {
  await expect(invitePanel(world).getByRole("button", { name: "產生邀請", exact: true })).toBeVisible();
  await expect(invitePanel(world).locator(".invite-copy-value")).toHaveCount(0);
});

Then('邀請區塊顯示已由 {string} 使用', async ({ world }: { world: FrontendWorld }, userName: string) => {
  await expect(invitePanel(world).getByText(new RegExp(`已由 ${emailFor(userName)} 於 .+ 使用`))).toBeVisible();
});
