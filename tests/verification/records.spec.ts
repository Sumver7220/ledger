import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";
import { test } from "./support/test";

type Records = Schemas["RecordsPage"];
const password = randomBytes(24).toString("base64url");
const email = `records-${randomUUID()}@example.invalid`;
let ledgerId: string;
let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
const resultKey = (item: Records["items"][number]) => item.transaction ? `transaction:${item.transaction.transactionId}` : item.refund ? `refund:${item.refund.refundId}` : `debt:${item.debt!.debtId}`;
const json = async (request: APIRequestContext, query = "") => {
  const response = await request.get(`/api/v1/records?${query}`);
  expect(response.status()).toBe(200);
  return await response.json() as Records;
};
const visit = async (page: Page, path: string) => { await page.goto(path); await page.waitForLoadState("networkidle"); };

test.beforeAll(async ({ request }) => {
  await createCredentialUser(email, password, "分頁驗證");
  const login = await request.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(login.ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  const categoryId = settings.defaults.category!.categoryId;
  const incomeCategoryId = settings.categories.find((category) => category.kind === "income")!.categoryId;
  const paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  for (let offset = 0; offset < 10000; offset += 1000) {
    await prisma.transaction.createMany({ data: Array.from({ length: 1000 }, (_, index) => {
      const number = offset + index;
      return { ledgerId, kind: number % 10 === 0 ? "income" as const : "expense" as const, title: `歷史記錄 ${String(number).padStart(5, "0")}`, amount: number % 10 === 0 ? 1000 : 10, categoryId: number % 10 === 0 ? incomeCategoryId : categoryId, paymentSourceId: number % 10 === 0 ? null : paymentSourceId, paymentMethod: number % 10 === 0 ? null : "cash" as const, createdVia: "web" as const, transactionDate: new Date(Date.UTC(2018, 0, 1 + number % 2800)) };
    }) });
  }
  const anchor = await prisma.transaction.create({ data: { ledgerId, kind: "expense", title: "月曆基準", amount: 5000, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date("2026-11-05") } });
  await prisma.transaction.createMany({ data: Array.from({ length: 112 }, (_, number) => ({ ledgerId, kind: "expense", title: `同一天 ${String(number).padStart(3, "0")}`, amount: 100, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date("2026-11-05") })) });
  await prisma.refund.createMany({ data: Array.from({ length: 55 }, () => ({ ledgerId, transactionId: anchor.id, amount: 1, selfAmount: 1, createdVia: "web", refundDate: new Date("2026-11-05") })) });
  const counterparty = await prisma.counterparty.create({ data: { ledgerId, name: "測試對象" } });
  await prisma.debt.createMany({ data: Array.from({ length: 60 }, () => ({ ledgerId, counterpartyId: counterparty.id, direction: "lent", originalAmount: 20, occurredOn: new Date("2026-11-05"), createdVia: "web" })) });
  state = await request.storageState();
});
test.beforeEach(async ({ context }) => { await context.addCookies(state.cookies); });
test.afterAll(async () => { await prisma.$disconnect(); });

test("bounded first page has authoritative full totals and a measured payload", async ({ page }) => {
  const timings: number[] = [];
  let bytes = 0;
  let first: Records | undefined;
  for (let index = 0; index < 5; index++) {
    const start = performance.now();
    const response = await page.request.get("/api/v1/records");
    const body = await response.body();
    timings.push(Math.round(performance.now() - start));
    bytes = body.length;
    first = JSON.parse(body.toString()) as Records;
    expect(first.items).toHaveLength(50);
    expect(first.count).toBe(10228);
  }
  const aggregate = await prisma.transaction.aggregate({ where: { ledgerId, kind: "expense" }, _sum: { amount: true } });
  expect(first!.totals).toEqual({ income: 1000000, expense: aggregate._sum.amount! - 55, refunds: 55, net: 1000000 - aggregate._sum.amount! + 55 });
  expect(bytes).toBeLessThan(150000);
  mkdirSync("test-results/verification", { recursive: true });
  writeFileSync("test-results/verification/performance.json", JSON.stringify({ records: first!.count, pageSize: first!.items.length, responseBytes: bytes, samplesMs: timings, mode: "local Next dev; first request includes compilation" }, null, 2));
});

test("mixed transaction/refund/debt pages preserve microsecond ordering with no omissions", async ({ page }) => {
  const expected = await prisma.$queryRaw<{ key: string }[]>`SELECT kind || ':' || id::text AS key FROM (
    SELECT 'transaction' AS kind, transaction_id AS id, transaction_date AS date, created_at FROM transactions WHERE ledger_id=${ledgerId}::uuid AND transaction_date='2026-11-05'
    UNION ALL SELECT 'refund', refund_id, refund_date, created_at FROM refunds WHERE ledger_id=${ledgerId}::uuid AND refund_date='2026-11-05'
    UNION ALL SELECT 'debt', debt_id, occurred_on, created_at FROM debts WHERE ledger_id=${ledgerId}::uuid AND occurred_on='2026-11-05'
  ) records ORDER BY date DESC, created_at DESC, id DESC, kind DESC`;
  const seen: string[] = [];
  let cursor: string | null = null;
  let previousTotals: Records["totals"] | undefined;
  do {
    const params = new URLSearchParams({ from: "2026-11-05", to: "2026-11-05", limit: "7" });
    if (cursor) params.set("cursor", cursor);
    const result = await json(page.request, params.toString());
    expect(result.items.length).toBeLessThanOrEqual(7);
    expect(result.count).toBe(expected.length);
    if (previousTotals) expect(result.totals).toEqual(previousTotals);
    previousTotals = result.totals;
    seen.push(...result.items.map(resultKey));
    cursor = result.nextCursor;
    expect(seen.length).toBeLessThanOrEqual(expected.length);
  } while (cursor);
  expect(seen).toEqual(expected.map((row) => row.key));
  expect(new Set(seen).size).toBe(expected.length);
});

test("invalid sizes, corrupted cursors and changed filters are rejected", async ({ page }) => {
  for (const query of ["limit=0", "limit=101", "limit=1.5", "cursor=broken"]) expect((await page.request.get(`/api/v1/records?${query}`)).status()).toBe(422);
  const first = await json(page.request);
  expect((await page.request.get(`/api/v1/records?q=other&cursor=${first.nextCursor}`)).status()).toBe(422);
  const limit = await json(page.request, "limit=100");
  expect(limit.items).toHaveLength(100);
});

test("continuation still works when the cursor record was deleted", async ({ page }) => {
  const first = await json(page.request, "recordType=income&limit=2");
  const deleted = first.items.at(-1)!.transaction!.transactionId;
  await prisma.transaction.delete({ where: { id: deleted } });
  try {
    const next = await json(page.request, new URLSearchParams({ recordType: "income", limit: "2", cursor: first.nextCursor! }).toString());
    expect(next.items).toHaveLength(2);
    expect(next.items.map(resultKey)).not.toContain(`transaction:${deleted}`);
    expect(next.items.map(resultKey).some((key) => first.items.map(resultKey).includes(key))).toBe(false);
  } finally {
    // 後續情境不依賴固定總數；此驗證不修改非本次隔離資料庫。
  }
});

test("desktop paging bounds the DOM, supports previous and restores the page after details", async ({ page }) => {
  for (const width of [1440, 390]) {
  await page.setViewportSize({ width, height: 1000 });
  await visit(page, "/records?month=all");
  await expect(page.locator(".record-row")).toHaveCount(50);
  const firstTitle = await page.locator(".record-main a").first().innerText();
  const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
  await pager.getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(pager).toContainText("第 2 頁");
  await expect(page.locator(".record-row")).toHaveCount(50);
  const target = page.locator(".record-main a").nth(8);
  await target.scrollIntoViewIfNeeded();
  const position = await page.evaluate(() => ({ inner: document.querySelector(".records-scroll")!.scrollTop, window: scrollY }));
  const href = await target.getAttribute("href");
  await target.click();
  await page.waitForURL(/\/(records|balances)\/[a-f0-9-]+/);
  await page.goBack();
  await expect(pager).toContainText("第 2 頁");
  await expect(page.locator(`.record-main a[href="${href}"]`).first()).toBeVisible();
  await expect.poll(async () => page.evaluate((saved) => Math.abs(document.querySelector(".records-scroll")!.scrollTop - saved.inner) + Math.abs(scrollY - saved.window), position)).toBeLessThan(3);
  await pager.getByRole("button", { name: "上一頁", exact: true }).click();
  await expect(page.locator(".record-main a").first()).toHaveText(firstTitle);
  await page.screenshot({ path: `test-results/verification/records-return-${width}.png` });
  }
});

test("search resets paging including returning to an earlier filter", async ({ page }) => {
  await visit(page, "/records?month=all");
  const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
  await pager.getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(pager).toContainText("第 2 頁");
  await page.getByLabel("搜尋紀錄", { exact: true }).fill("歷史記錄");
  await expect(pager).toContainText("第 1 頁");
  await expect(page.locator(".record-main a").first()).toContainText("歷史記錄");
  await page.getByLabel("搜尋紀錄", { exact: true }).fill("");
  await expect(pager).toContainText("第 1 頁");
});

test("calendar uses full monthly day totals and paginates selected-day records", async ({ page }) => {
  const month = await json(page.request, "month=2026-11");
  expect(month.items).toHaveLength(50);
  expect(month.days!.reduce((sum, day) => sum + day.expense, 0)).toBe(month.totals.expense);
  expect(month.days!.find((day) => day.date === "2026-11-05")!.expense).toBe(16145);
  await visit(page, "/records?month=2026-11&view=calendar");
  await page.getByRole("button", { name: /^11月5日，/ }).click();
  const detail = page.getByRole("region", { name: "當天紀錄" });
  await expect(detail.locator(".record-row")).toHaveCount(50);
  const pager = detail.getByRole("navigation", { name: "當天紀錄分頁" });
  await pager.getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(pager).toContainText("第 2 頁");
  await expect(detail.locator(".record-row")).toHaveCount(50);
  await page.getByRole("button", { name: /^11月6日，/ }).click();
  await expect(detail.getByRole("heading", { name: "這天沒有紀錄" })).toBeVisible();
  await expect(detail.locator(".record-row")).toHaveCount(0);
});

test("small calendar results reuse complete data without extra requests", async ({ page }) => {
  await visit(page, "/records?month=2026-11&q=" + encodeURIComponent("同一天 000"));
  await expect(page.locator(".record-row")).toHaveCount(1);
  let requests = 0;
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/v1/records") requests++; });
  await page.getByRole("radiogroup", { name: "檢視方式" }).getByText("月曆", { exact: true }).click();
  await page.getByRole("button", { name: /^11月5日，/ }).click();
  await expect(page.getByRole("region", { name: "當天紀錄" }).locator(".record-row")).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  expect(requests).toBe(0);
});

test("failed next page hides stale rows and can retry without changing the totals", async ({ page }) => {
  await visit(page, "/records?month=all");
  const total = await page.locator(".records-summary strong").innerText();
  await page.route("**/api/v1/records?**", async (route) => {
    if (new URL(route.request().url()).searchParams.has("cursor")) await route.abort("failed"); else await route.continue();
  });
  await page.getByRole("navigation", { name: "紀錄分頁", exact: true }).getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("目前無法載入紀錄");
  await expect(page.locator(".record-row")).toHaveCount(0);
  await expect(page.locator(".records-summary strong")).toHaveText(total);
  await expect(page.getByRole("navigation", { name: "紀錄分頁", exact: true }).getByRole("button", { name: "上一頁", exact: true })).toBeEnabled();
  await page.unrouteAll({ behavior: "wait" });
  await page.getByRole("button", { name: "重試", exact: true }).click();
  await expect(page.locator(".record-row")).toHaveCount(50);
});

test("mobile paging remains usable at 320px and in dark theme", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await visit(page, "/records?month=all");
  await page.evaluate(() => localStorage.setItem("mantine-color-scheme-value", "dark"));
  await page.reload();
  const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
  const next = pager.getByRole("button", { name: "下一頁", exact: true });
  await next.scrollIntoViewIfNeeded();
  expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await next.click();
  await expect(pager).toContainText("第 2 頁");
  await expect(page.locator(".record-row")).toHaveCount(50);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await pager.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/verification/records-mobile-dark.png" });
});

test("shared styles keep ten routes usable on desktop mobile and both themes", async ({ page }) => {
  const transaction = await prisma.transaction.findFirstOrThrow({ where: { ledgerId, title: "月曆基準" } });
  const routes = ["/overview", "/records?month=2026-11", "/analysis", "/settings", "/scheduled", "/budgets/2026-11", "/balances", "/reconcile", "/settings/import?kind=full_backup", `/records/${transaction.id}`];
  await visit(page, "/overview");
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => localStorage.setItem("mantine-color-scheme-value", value), theme);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const [index, route] of routes.entries()) {
        await visit(page, route);
        await expect(page.locator("main h1")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} at ${width} ${theme}`).toBe(width);
        await page.keyboard.press("Tab");
        await expect(page.getByRole("link", { name: "跳到主要內容", exact: true })).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(page.locator("main")).toBeFocused();
        await page.screenshot({ path: `test-results/verification/layout-${index}-${width}-${theme}.png` });
      }
    }
  }
});

test("a damaged saved cursor can recover to the first page", async ({ page }) => {
  const owner = (await prisma.ledger.findUniqueOrThrow({ where: { id: ledgerId } })).ownerUserId;
  await visit(page, "/overview");
  await page.evaluate((userId) => {
    sessionStorage.setItem(`ledger:records-scroll:${userId}`, JSON.stringify({ key: "list|cursor=broken", queryKey: "", top: 0, windowTop: 0, cursors: [null, "broken"], page: 1, selected: "" }));
  }, owner);
  await visit(page, "/records?month=all");
  await expect(page.locator("main").getByRole("alert")).toContainText("篩選條件不正確");
  await page.getByRole("button", { name: "回第一頁", exact: true }).click();
  await expect(page.locator(".record-row")).toHaveCount(50);
  await expect(page.getByRole("navigation", { name: "紀錄分頁", exact: true })).toContainText("第 1 頁");
});
