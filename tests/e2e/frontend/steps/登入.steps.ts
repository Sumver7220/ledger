// 權威 DSL：specs/truth/features/frontend/登入/dsl.md
import { expect, type Browser, type Page } from "@playwright/test";
import { TEST_USER_PASSWORD } from "../../shared/users";
import { Given, Then, When } from "../support/fixtures";
import type { FrontendWorld } from "../support/world";

const signInPages = new WeakMap<FrontendWorld, Page>();
const currentPage = (world: FrontendWorld) => signInPages.get(world) ?? world.page;
const isSignIn = (url: URL) => url.pathname === "/sign-in";

Given('{string} 還沒登入，正在登入頁', async ({ world, browser }: { world: FrontendWorld; browser: Browser }, userName: string) => {
  world.currentUserName = userName;
  await world.user(userName);
  const context = await browser.newContext({ baseURL: world.baseUrl, viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "登入", exact: true })).toBeVisible();
  signInPages.set(world, page);
});

Given('登入請求會連線失敗', async ({ world }: { world: FrontendWorld }) => {
  await currentPage(world).route(/\/api\/auth\/sign-in\/email/, (route) => route.abort("connectionfailed"));
});

Given('登入請求會回應嘗試次數太多', async ({ world }: { world: FrontendWorld }) => {
  await currentPage(world).route(/\/api\/auth\/sign-in\/email/, (route) => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ message: "Too many requests" }) }));
});

async function fillAndSubmit(page: Page, email: string, password: string) {
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
}

When('{string} 輸入正確的電子郵件與密碼並登入', async ({ world }: { world: FrontendWorld }, userName: string) => {
  const user = await world.user(userName);
  await fillAndSubmit(currentPage(world), user.email, TEST_USER_PASSWORD);
});

When('{string} 輸入錯誤的密碼並登入', async ({ world }: { world: FrontendWorld }, userName: string) => {
  const user = await world.user(userName);
  await fillAndSubmit(currentPage(world), user.email, `${TEST_USER_PASSWORD}-wrong`);
});

Then('畫面進入總覽', async ({ world }: { world: FrontendWorld }) => {
  await currentPage(world).waitForURL((url) => url.pathname === "/overview");
});

Then('登入頁顯示錯誤 {string}', async ({ world }: { world: FrontendWorld }, message: string) => {
  const page = currentPage(world);
  await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
  expect(isSignIn(new URL(page.url()))).toBe(true);
  await expect(page.getByRole("button", { name: "登入", exact: true })).toBeEnabled();
});

Given('{string} 的登入已過期', async ({ world }: { world: FrontendWorld }, userName: string) => {
  await (await world.pageFor(userName)).context().clearCookies();
});

When('{string} 點選側欄的 {string}', async ({ world }: { world: FrontendWorld }, _userName: string, name: string) => {
  await world.page.locator(".desktop-sidebar").getByRole("link", { name, exact: true }).click();
});

Then('畫面回到登入頁，並提示 {string}', async ({ world }: { world: FrontendWorld }, message: string) => {
  const page = world.page;
  await page.waitForURL((url) => isSignIn(url));
  await expect(page.getByText(message, { exact: true })).toBeVisible();
});

When('{string} 開啟登入頁', async ({ world }: { world: FrontendWorld }, userName: string) => {
  await (await world.pageFor(userName)).goto("/sign-in");
});
