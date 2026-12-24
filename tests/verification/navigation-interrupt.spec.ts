import { expect, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import { test } from "./support/test";

// 換頁還沒完成時，原本那頁的資料才送達：畫面仍要到使用者點的那一頁（known-issues #15）。
// 用攔截固定先後：頁面資料先扣住 → 點側邊欄 → 換頁請求也扣住 → 放行頁面資料 → 最後放行換頁。
let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;

test.beforeAll(async ({ request }) => {
  const email = `navigation-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "換頁先後");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  state = await request.storageState();
});
test.beforeEach(async ({ context }) => { await context.addCookies(state.cookies); });
test.afterAll(async () => { await prisma.$disconnect(); });

/** 扣住符合條件的請求，直到呼叫 release。 */
async function hold(page: Page, matches: (url: URL, headers: Record<string, string>) => boolean) {
  const waiting: Route[] = [];
  let open = false;
  await page.route((url) => url.hostname === "localhost", async (route) => {
    if (open || !matches(new URL(route.request().url()), route.request().headers())) return route.fallback();
    waiting.push(route);
  });
  return {
    arrived: () => expect.poll(() => waiting.length).toBeGreaterThan(0),
    release: async () => { open = true; await Promise.all(waiting.splice(0).map((route) => route.continue())); },
  };
}

for (const { name, path, api } of [
  { name: "分析", path: "/analysis", api: "/api/v1/analysis/month" },
  { name: "所有紀錄", path: "/records", api: "/api/v1/records" },
]) {
  test(`${name}頁的資料在換頁途中送達，仍會到點選的頁面`, async ({ page }) => {
    // 先開過設定頁，排除第一次編譯的時間。
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    const data = await hold(page, (url) => url.pathname === api);
    await page.goto(path);
    await data.arrived();
    const navigation = await hold(page, (url, headers) => url.pathname === "/settings" && headers.rsc !== undefined);
    await page.locator(".desktop-sidebar").getByRole("link", { name: "設定", exact: true }).click();
    await navigation.arrived();
    const loaded = page.waitForResponse((response) => new URL(response.url()).pathname === api);
    await data.release();
    await loaded;
    await page.waitForTimeout(500);
    await navigation.release();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole("heading", { level: 1, name: "設定" }).filter({ visible: true })).toBeVisible();
  });
}
