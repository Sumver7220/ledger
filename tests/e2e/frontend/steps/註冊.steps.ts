// 權威 DSL：specs/truth/features/frontend/註冊/dsl.md
import { expect, type Browser, type Page } from "@playwright/test";
import { emailFor, TEST_USER_PASSWORD } from "../../shared/users";
import { Given, Then, When } from "../support/fixtures";
import type { FrontendWorld } from "../support/world";
import { currentInvite, inviteCodeOf } from "./邀請.steps";

const signUpPages = new WeakMap<FrontendWorld, Page>();
const pageOf = (world: FrontendWorld) => signUpPages.get(world)!;

// 「畫面進入總覽」由登入 steps 提供，讀 world.page；所以這裡開的頁面登記為該使用者的 page。
async function openPage(world: FrontendWorld, browser: Browser, userName: string, path: string) {
  const context = await browser.newContext({ baseURL: world.baseUrl, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.getByRole("heading", { name: path.startsWith("/sign-up") ? "註冊" : "登入", exact: true })).toBeVisible();
  signUpPages.set(world, page);
  world.currentUserName = userName;
  world.pages[userName] = page;
}

Given('{string} 還沒有帳號，正在註冊頁', async ({ world, browser }: { world: FrontendWorld; browser: Browser }, userName: string) => {
  await openPage(world, browser, userName, "/sign-up");
});

Given('{string} 還沒登入，正在註冊頁', async ({ world, browser }: { world: FrontendWorld; browser: Browser }, userName: string) => {
  await world.user(userName);
  await openPage(world, browser, userName, "/sign-up");
});

Given('{string} 還沒有帳號，正在登入頁', async ({ world, browser }: { world: FrontendWorld; browser: Browser }, userName: string) => {
  await openPage(world, browser, userName, "/sign-in");
});

Given('{string} 開啟 {string} 的邀請連結', async ({ world, browser }: { world: FrontendWorld; browser: Browser }, userName: string, inviterName: string) => {
  await openPage(world, browser, userName, `/sign-up?invite=${inviteCodeOf(world, inviterName)}`);
});

When('{string} 點選登入頁的註冊連結', async ({ world }: { world: FrontendWorld }, userName: string) => {
  expect(world.currentUserName).toBe(userName);
  await pageOf(world).getByRole("link", { name: "註冊", exact: true }).click();
});

Then('畫面顯示註冊頁', async ({ world }: { world: FrontendWorld }) => {
  const page = pageOf(world);
  await page.waitForURL((url) => url.pathname === "/sign-up");
  await expect(page.getByRole("heading", { name: "註冊", exact: true })).toBeVisible();
});

Then('邀請碼欄位帶入 {string} 的邀請碼且無法修改', async ({ world }: { world: FrontendWorld }, inviterName: string) => {
  const field = pageOf(world).locator('input[name="inviteCode"]');
  await expect(field).toHaveValue(inviteCodeOf(world, inviterName));
  await expect(field).toBeDisabled();
});

async function fillAndSubmit(page: Page, input: { name: string; email: string; confirm?: string; inviteCode?: string }) {
  await page.locator('input[name="name"]').fill(input.name);
  await page.locator('input[name="email"]').fill(input.email);
  await page.locator('input[name="password"]').fill(TEST_USER_PASSWORD);
  await page.locator('input[name="confirmPassword"]').fill(input.confirm ?? TEST_USER_PASSWORD);
  if (input.inviteCode !== undefined) await page.locator('input[name="inviteCode"]').fill(input.inviteCode);
  await page.getByRole("button", { name: "建立帳號", exact: true }).click();
}

When('{string} 填寫註冊資料並送出', async ({ world }: { world: FrontendWorld }, userName: string) => {
  await fillAndSubmit(pageOf(world), { name: userName, email: emailFor(userName) });
});

When('{string} 填寫註冊資料並輸入 {string} 的邀請碼', async ({ world }: { world: FrontendWorld }, userName: string, inviterName: string) => {
  await fillAndSubmit(pageOf(world), { name: userName, email: emailFor(userName), inviteCode: inviteCodeOf(world, inviterName).toLowerCase() });
});

When('{string} 填寫註冊資料並輸入錯誤的邀請碼', async ({ world }: { world: FrontendWorld }, userName: string) => {
  await fillAndSubmit(pageOf(world), { name: userName, email: emailFor(userName), inviteCode: "ZZZZZZ" });
});

When('{string} 以已註冊的電子郵件與 {string} 的邀請碼註冊', async ({ world }: { world: FrontendWorld }, userName: string, inviterName: string) => {
  const user = await world.user(userName);
  await fillAndSubmit(pageOf(world), { name: userName, email: user.email, inviteCode: inviteCodeOf(world, inviterName) });
});

When('{string} 填寫註冊資料但確認密碼不同', async ({ world }: { world: FrontendWorld }, userName: string) => {
  await fillAndSubmit(pageOf(world), { name: userName, email: emailFor(userName), confirm: `${TEST_USER_PASSWORD}-other`, inviteCode: "ZZZZZZ" });
});

Then('註冊頁顯示錯誤 {string}', async ({ world }: { world: FrontendWorld }, message: string) => {
  const page = pageOf(world);
  // 伺服器回的錯誤在表單底部（role=alert），欄位本身的錯誤（例如兩次密碼不同）顯示在該欄位下方，兩種都算顯示錯誤。
  await expect(page.locator("form").getByText(message, { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/sign-up");
  await expect(page.getByRole("button", { name: "建立帳號", exact: true })).toBeEnabled();
});

Then('註冊頁提示 {string}', async ({ world }: { world: FrontendWorld }, message: string) => {
  const page = pageOf(world);
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.locator('input[name="inviteCode"]')).toBeEditable();
});

Then('{string} 的邀請仍可使用', async ({ world }: { world: FrontendWorld }, inviterName: string) => {
  const invite = await currentInvite(world, inviterName);
  expect(invite).toMatchObject({ status: "active", code: inviteCodeOf(world, inviterName) });
});
