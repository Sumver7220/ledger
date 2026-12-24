import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";
import { test } from "./support/test";

// F01：金額不可因失焦、格式化或送出被默默改成另一個合法金額。
// 每種非法輸入都以三種方式送出（點儲存、按 Enter、先切換欄位再點儲存），必須都不寫入交易。
let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
let ledgerId: string;
let categoryId: string;
let paymentSourceId: string;

const invalidCases = [
  { raw: "", message: "請輸入金額" },
  { raw: "0", message: "金額需為大於 0 的整數元" },
  { raw: "1.5", message: "金額需為大於 0 的整數元" },
  { raw: "-5", message: "金額不可為負數" },
  { raw: "2000000001", message: "金額不可超過 $2,000,000,000" },
] as const;
const submitModes = ["click", "enter", "blur"] as const;
type SubmitMode = typeof submitModes[number];

const visit = async (page: Page, path: string) => { await page.goto(path); await page.waitForLoadState("networkidle"); };
const mutations = (page: Page, pattern: RegExp) => {
  const seen: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET" && pattern.test(new URL(request.url()).pathname)) seen.push(`${request.method()} ${request.postData() ?? ""}`); });
  return seen;
};
async function submit(page: Page, amount: Locator, save: Locator, mode: SubmitMode) {
  if (mode === "enter") { await amount.focus(); await amount.press("Enter"); return; }
  if (mode === "blur") { await amount.focus(); await amount.press("Tab"); }
  await save.click();
}
async function openEntry(page: Page) {
  // 桌面是側欄「＋ 記一筆」，手機／平板是底部「＋記帳」。
  await page.getByRole("button", { name: /^＋ ?記(一筆|帳)$/ }).filter({ visible: true }).first().click();
  const sheet = page.getByRole("dialog", { name: "記一筆" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "儲存" })).toBeEnabled();
  return { sheet, title: sheet.getByRole("textbox", { name: "項目" }), amount: sheet.getByRole("textbox", { name: "金額（元）" }), save: sheet.getByRole("button", { name: "儲存" }) };
}
const transactionCount = () => prisma.transaction.count({ where: { ledgerId } });

test.beforeAll(async ({ request }) => {
  const email = `amount-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "金額驗證");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  categoryId = settings.defaults.category!.categoryId;
  paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  state = await request.storageState();
});
test.beforeEach(async ({ context }) => { await context.addCookies(state.cookies); });
test.afterAll(async () => { await prisma.$disconnect(); });

test("new entry keeps invalid amounts as typed, explains them and never writes a transaction", async ({ page }) => {
  const posts = mutations(page, /^\/api\/v1\/transactions$/);
  const before = await transactionCount();
  await visit(page, "/overview");
  const { title, amount, save } = await openEntry(page);
  await title.fill("零元驗證");
  for (const { raw, message } of invalidCases) {
    for (const mode of submitModes) {
      await amount.fill(raw);
      await submit(page, amount, save, mode);
      await expect(amount, `${JSON.stringify(raw)} via ${mode}`).toHaveValue(raw);
      await expect(amount).toHaveAttribute("aria-invalid", "true");
      await expect(amount).toHaveAccessibleDescription(message);
      if (mode !== "blur") await expect(amount).toBeFocused();
      await expect(title).toHaveValue("零元驗證");
    }
  }
  expect(posts).toEqual([]);
  expect(await transactionCount()).toBe(before);
});

test("new entry stores legal amounts exactly as typed with every submit method", async ({ page }) => {
  await visit(page, "/overview");
  const cases = [{ raw: "1", mode: "click" }, { raw: "1234", mode: "enter" }, { raw: "2000000000", mode: "blur" }, { raw: "007", mode: "blur", stored: 7 }] as const;
  for (const item of cases) {
    const { title, amount, save } = await openEntry(page);
    const name = `合法金額 ${item.raw} ${item.mode}`;
    await title.fill(name);
    await amount.fill(item.raw);
    await submit(page, amount, save, item.mode);
    const stored = "stored" in item ? item.stored : Number(item.raw);
    await expect(page.getByText(`已儲存「${name}」$${stored.toLocaleString("zh-TW")}`)).toBeVisible();
    const saved = await prisma.transaction.findFirstOrThrow({ where: { ledgerId, title: name } });
    expect(saved.amount).toBe(stored);
  }
});

test("a failed save keeps every filled value and the amount", async ({ page }) => {
  await visit(page, "/overview");
  await page.route("**/api/v1/transactions", (route) => route.request().method() === "POST" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL", message: "暫時無法儲存，請稍後再試" } }) }) : route.fallback());
  const { sheet, title, amount, save } = await openEntry(page);
  await title.fill("失敗保留");
  await sheet.getByRole("textbox", { name: "商家" }).fill("測試商家");
  await amount.fill("321");
  await save.click();
  await expect(sheet.getByRole("alert")).toHaveText("暫時無法儲存，請稍後再試");
  await expect(title).toHaveValue("失敗保留");
  await expect(sheet.getByRole("textbox", { name: "商家" })).toHaveValue("測試商家");
  await expect(amount).toHaveValue("321");
  await page.unroute("**/api/v1/transactions");
  expect(await prisma.transaction.count({ where: { ledgerId, title: "失敗保留" } })).toBe(0);
});

test("editing a transaction rejects invalid amounts without PATCH and saves legal ones exactly", async ({ page }) => {
  const created = await prisma.transaction.create({ data: { ledgerId, kind: "expense", title: "編輯驗證", amount: 500, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date("2026-11-10") } });
  const patches = mutations(page, /^\/api\/v1\/transactions\/[^/]+$/);
  await visit(page, `/records/${created.id}`);
  await page.getByRole("button", { name: "修改" }).click();
  const amount = page.getByRole("textbox", { name: "金額" });
  const save = page.getByRole("button", { name: "儲存" });
  await expect(amount).toHaveValue("500");
  for (const { raw, message } of invalidCases) {
    for (const mode of submitModes) {
      await amount.fill(raw);
      await submit(page, amount, save, mode);
      await expect(amount, `${JSON.stringify(raw)} via ${mode}`).toHaveValue(raw);
      await expect(amount).toHaveAttribute("aria-invalid", "true");
      await expect(amount).toHaveAccessibleDescription(message);
    }
  }
  expect(patches).toEqual([]);
  expect((await prisma.transaction.findUniqueOrThrow({ where: { id: created.id } })).amount).toBe(500);

  // 非法值留在畫面時重新整理，草稿仍顯示原本輸入，不會換成另一個金額。
  await amount.fill("0");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("textbox", { name: "金額" })).toHaveValue("0");
  await expect((await prisma.transaction.findUniqueOrThrow({ where: { id: created.id } })).amount).toBe(500);

  for (const [raw, mode] of [["1", "click"], ["2468", "enter"], ["77", "blur"]] as const) {
    if (await page.getByRole("button", { name: "修改" }).isVisible()) await page.getByRole("button", { name: "修改" }).click();
    const field = page.getByRole("textbox", { name: "金額" });
    await field.fill(raw);
    await submit(page, field, page.getByRole("button", { name: "儲存" }), mode);
    await expect(page.getByRole("status").filter({ hasText: "已儲存" })).toBeVisible();
    expect((await prisma.transaction.findUniqueOrThrow({ where: { id: created.id } })).amount).toBe(Number(raw));
    await expect(page.locator(".transaction-amount > p").first()).toHaveText(`−$${Number(raw).toLocaleString("zh-TW")}`);
  }
});

// 07fa8af（2026-11-21）起記帳表單不再提供「代墊」分頁，畫面上走不到分攤表單；
// 資料與 API 仍保留。入口恢復時拿掉 skip 即可。
test.skip("split entry keeps self share 0 legal but rejects a 0 share", async ({ page }) => {
  const posts = mutations(page, /^\/api\/v1\/split-payments$/);
  await visit(page, "/overview");
  const { sheet, title } = await openEntry(page);
  await sheet.getByRole("tab", { name: "代墊" }).click();
  await title.fill("分攤驗證");
  await sheet.getByRole("textbox", { name: "付款合計（元）" }).fill("300");
  const self = sheet.getByRole("textbox", { name: "自己分攤（元）" });
  const share = sheet.getByRole("textbox", { name: "分攤金額 1" });
  await self.fill("0");
  await share.fill("0");
  await sheet.getByLabel("對象 1").fill("小明");
  await sheet.getByRole("button", { name: "儲存" }).click();
  await expect(share).toHaveValue("0");
  await expect(share).toHaveAccessibleDescription("金額需為大於 0 的整數元");
  await expect(self).toHaveValue("0");
  await expect(self).not.toHaveAttribute("aria-invalid", "true");
  expect(posts).toEqual([]);
  await share.fill("300");
  await sheet.getByRole("button", { name: "儲存" }).click();
  await expect(page.getByText("已儲存「分攤驗證」$300")).toBeVisible();
  const saved = await prisma.transaction.findFirstOrThrow({ where: { ledgerId, title: "分攤驗證" } });
  expect(saved.amount).toBe(0);
});

test("API still rejects invalid amounts on create and update", async ({ page }) => {
  const created = await prisma.transaction.create({ data: { ledgerId, kind: "expense", title: "後端驗證", amount: 900, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date("2026-11-10") } });
  const before = await transactionCount();
  for (const amount of [0, -1, 1.5, 2_000_000_001, "100", null]) {
    const response = await page.request.post("/api/v1/transactions", { headers: { "idempotency-key": randomUUID() }, data: { kind: "expense", title: "後端驗證", amount, transactionDate: "2026-11-10", categoryId, paymentMethod: "cash", paymentSourceId } });
    expect(response.status(), `POST ${JSON.stringify(amount)}`).toBe(422);
    const patch = await page.request.patch(`/api/v1/transactions/${created.id}`, { headers: { "if-match": "1" }, data: { amount } });
    expect(patch.status(), `PATCH ${JSON.stringify(amount)}`).toBe(422);
  }
  expect(await transactionCount()).toBe(before);
  expect((await prisma.transaction.findUniqueOrThrow({ where: { id: created.id } })).amount).toBe(900);
});

test("amount error state stays readable across viewports, palettes and brightness", async ({ page }, testInfo) => {
  for (const [width, height, palette, scheme] of [[1440, 1000, "sage", "light"], [390, 844, "blue", "dark"], [390, 844, "sage", "dark"], [820, 1180, "blue", "light"]] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: scheme });
    await page.addInitScript((value) => { try { localStorage.setItem("ledger-palette", value); } catch { /* 無法保存時用預設。 */ } }, palette);
    await visit(page, "/overview");
    const { title, amount, save } = await openEntry(page);
    await title.fill("畫面檢查");
    await amount.fill("0");
    await save.click();
    await expect(amount).toHaveAccessibleDescription("金額需為大於 0 的整數元");
    await expect(amount).toBeInViewport();
    const description = page.locator(".mantine-InputWrapper-error").filter({ hasText: "金額需為大於 0 的整數元" });
    await expect(description).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`amount-error-${width}-${palette}-${scheme}.png`) });
    await page.keyboard.press("Escape");
  }
});
