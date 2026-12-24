import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";
import { newTestContext, test } from "./support/test";

// 記一筆的版面量測：不同大小的螢幕都不可水平捲動、按鍵夠大、換內容時鍵盤不動。行為規則在 specs/truth/features/frontend。
let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;

test.use({ actionTimeout: 5_000 });
test.describe.configure({ timeout: 30_000 });
test.beforeAll(async ({ request }) => {
  const email = `entry-form-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "表單驗證");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const food = settings.defaults.category!.categoryId;
  const post = (data: object) => request.post("/api/v1/categories", { data, headers: { "idempotency-key": randomUUID() } });
  for (const name of ["早餐", "午餐", "晚餐", "飲料", "聚餐"]) expect((await post({ name, kind: "expense", parentCategoryId: food })).ok()).toBe(true);
  for (const name of ["購物", "娛樂", "醫療", "進修課程"]) await post({ name, kind: "expense" });
  state = await request.storageState();
});
test.afterAll(async () => { await prisma.$disconnect(); });

async function openSheet(page: Page) {
  await page.goto("/overview");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^＋ ?記(一筆|帳)$/ }).filter({ visible: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "記一筆" });
  await expect(sheet.getByRole("button", { name: "儲存", exact: true })).toBeEnabled();
  await page.waitForTimeout(400);
  return sheet;
}

for (const [width, height] of [[390, 844], [390, 664], [375, 553], [320, 568], [667, 375], [820, 1180]] as const) {
  test(`手機 ${width}×${height}：不水平捲動、按鍵至少 44px、換內容時鍵盤不動`, async ({ browser }, testInfo) => {
    const context = await newTestContext(browser, { storageState: state, viewport: { width, height }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const sheet = await openSheet(page);
    const pad = sheet.getByRole("group", { name: "金額鍵盤" });
    const before = (await pad.boundingBox())!;
    for (const key of ["1", "2", "0", "加", "4", "5"]) await pad.getByRole("button", { name: key, exact: true }).click();
    await expect(sheet.locator(".entry-amount-total")).toHaveText("$165");
    await page.screenshot({ path: testInfo.outputPath("typed.png") });
    const tops = async () => sheet.evaluate((element) => {
      const scroll = element.querySelector(".entry-quick-scroll")!;
      return Math.round(element.querySelector(".entry-keypad")!.getBoundingClientRect().top + scroll.scrollTop);
    });
    const start = await tops();
    await sheet.getByRole("radio", { name: "購物", exact: true }).click();
    await sheet.getByLabel("商家", { exact: true }).fill("一家名字特別長的連鎖生鮮超市");
    await sheet.getByLabel("項目", { exact: true }).fill("衛生紙");
    await sheet.getByLabel("備註", { exact: true }).fill("三層抽取式\n家裡用\n第三行");
    await page.screenshot({ path: testInfo.outputPath("note.png") });
    expect(await tops()).toBe(start);
    await sheet.getByRole("tab", { name: "收入", exact: true }).click();
    expect(await tops()).toBe(start);
    await page.screenshot({ path: testInfo.outputPath("income.png") });
    await sheet.getByRole("tab", { name: "支出", exact: true }).click();
    for (const key of await pad.getByRole("button").all()) {
      const box = (await key.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    expect(before.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const save = (await sheet.getByRole("button", { name: "儲存", exact: true }).boundingBox())!;
    expect(save.y + save.height).toBeLessThanOrEqual(height);
    await sheet.getByLabel("金額（元）").fill("2000000000");
    await page.screenshot({ path: testInfo.outputPath("largest.png") });
    const card = (await sheet.locator(".entry-card").boundingBox())!;
    const total = (await sheet.locator(".entry-amount-total").boundingBox())!;
    expect(total.x).toBeGreaterThanOrEqual(card.x);
    expect(total.x + total.width).toBeLessThanOrEqual(card.x + card.width);
    await context.close();
  });
}

for (const [palette, colorScheme] of [["sage", "light"], ["blue", "dark"]] as const) {
  test(`電腦 ${palette}-${colorScheme}：沒有數字鍵盤，視窗完整可見`, async ({ browser }, testInfo) => {
    const context = await newTestContext(browser, { storageState: state, viewport: { width: 1280, height: 720 }, colorScheme });
    await context.addInitScript((value) => localStorage.setItem("ledger-palette", value), palette);
    const page = await context.newPage();
    const sheet = await openSheet(page);
    await page.keyboard.type("1200/3+80");
    await expect(sheet.locator(".entry-amount-total")).toHaveText("$480");
    await expect(sheet.getByRole("group", { name: "金額鍵盤" })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("desktop.png") });
    const box = (await sheet.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    await sheet.getByLabel("金額（元）").fill("5-9");
    await sheet.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(sheet.getByText("金額不可為負數")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("desktop-error.png") });
    await context.close();
  });
}

test("系統鍵盤蓋住下半部時，儲存移到鍵盤上方，其他內容不動", async ({ browser }) => {
  const context = await newTestContext(browser, { storageState: state, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const sheet = await openSheet(page);
  // iPhone 的鍵盤只縮小 visual viewport，版面高度不變；瀏覽器測試不會真的出現鍵盤，所以改寫它回報的高度。
  const resize = (height: number) => page.evaluate((value) => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, value });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, height);
  const save = sheet.getByRole("button", { name: "儲存", exact: true });
  const card = sheet.locator(".entry-card");
  const before = { save: (await save.boundingBox())!, card: await card.boundingBox() };
  await sheet.getByLabel("商家", { exact: true }).fill("全聯");
  await resize(508);
  await expect.poll(async () => { const box = (await save.boundingBox())!; return box.y + box.height <= 508 && box.y > before.card!.y + before.card!.height; }).toBe(true);
  expect(await card.boundingBox()).toEqual(before.card);
  await expect(sheet.getByRole("button", { name: "關閉", exact: true })).toBeInViewport();
  await resize(844);
  await expect.poll(() => save.boundingBox()).toEqual(before.save);
  await context.close();
});

test("手機橫放時，按數字鍵盤看得到金額", async ({ browser }, testInfo) => {
  const context = await newTestContext(browser, { storageState: state, viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const sheet = await openSheet(page);
  for (const key of ["7", "0", "加"]) await sheet.getByRole("group", { name: "金額鍵盤" }).getByRole("button", { name: key, exact: true }).click();
  await expect(sheet.locator(".entry-amount-total")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("landscape.png") });
  await context.close();
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`手機打開時${reducedMotion === "reduce" ? "，系統設定減少動態就直接出現" : "從底部升起，留著草稿再打開也一樣"}`, async ({ browser }, testInfo) => {
    const context = await newTestContext(browser, { storageState: state, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion });
    const page = await context.newPage();
    await page.goto("/overview");
    await page.waitForLoadState("networkidle");
    // 按下去之後逐格記錄表單上緣的位置。
    const open = () => page.evaluate(() => new Promise<number[]>((resolve) => {
      const tops: number[] = [];
      const button = [...document.querySelectorAll<HTMLElement>("button")].find((item) => /^＋ ?記帳$/.test(item.getAttribute("aria-label") ?? item.textContent ?? "") && item.offsetParent !== null)!;
      const end = performance.now() + 700;
      const sample = () => {
        const top = document.querySelector('[role="dialog"][aria-label="記一筆"]')?.getBoundingClientRect().top;
        if (top) tops.push(Math.round(top));
        if (performance.now() < end) requestAnimationFrame(sample); else resolve(tops);
      };
      button.click();
      requestAnimationFrame(sample);
    }));
    const check = (tops: number[]) => {
      const last = tops.at(-1)!;
      if (reducedMotion === "reduce") return expect(new Set(tops)).toEqual(new Set([last]));
      expect(tops[0]).toBeGreaterThan(last + 200);
      expect(tops.every((top, index) => index === 0 || top <= tops[index - 1])).toBe(true);
    };
    const sheet = page.getByRole("dialog", { name: "記一筆" });
    const first = await open();
    await testInfo.attach("tops", { body: JSON.stringify(first) });
    check(first);
    const box = (await sheet.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(844);
    await sheet.getByRole("button", { name: "關閉", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    check(await open());
    if (reducedMotion === "reduce") return context.close();
    await sheet.getByRole("group", { name: "金額鍵盤" }).getByRole("button", { name: "7", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    check(await open());
    await expect(sheet.locator(".entry-amount-total")).toHaveText("$7");
    await context.close();
  });
}
