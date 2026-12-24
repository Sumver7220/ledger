import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";

// F07：BDD 之外的必要情境（規格第 5 節）——分頁＋捲動、重新整理、月曆、新分頁、暫存停用、
// 特殊字元與巢狀日期、白名單、未儲存確認、各入口返回、載入／失敗狀態，以及截圖、對比與觸控尺寸。
const outDir = "test-results/verification/f07";
const results: Record<string, unknown> = {};
const SPECIAL = "A&B +100% 午餐";
const LONG_TITLE = "長標題測試：這是一筆名稱非常長的支出，用來確認返回連結與標題在窄螢幕上不會重疊也不會造成橫向捲動";

let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
const ids = { special: "", long: "", split: "", debt: "", planTransaction: "", statementTransaction: "", batch: "", lastDelete: "", categoryId: "", paymentSourceId: "" };

const visit = async (page: Page, path: string) => { await page.goto(path); await page.waitForLoadState("networkidle"); };
const sortedParams = (url: string) => [...new URL(url, "http://x.invalid").searchParams].sort(([a, b], [c, d]) => a.localeCompare(c) || b.localeCompare(d));
const expectSameUrl = (actual: string, expected: string) => {
  expect(new URL(actual, "http://x.invalid").pathname).toBe(new URL(expected, "http://x.invalid").pathname);
  expect(sortedParams(actual)).toEqual(sortedParams(expected));
};
const relative = (page: Page) => { const url = new URL(page.url()); return `${url.pathname}${url.search}`; };
const fromOf = (href: string) => new URL(href, "http://x.invalid").searchParams.get("from");
const backLink = (page: Page) => page.locator("main a.transaction-back-link:visible");
const scrollState = (page: Page) => page.evaluate(() => { const el = [...document.querySelectorAll<HTMLElement>(".records-scroll")].find((item) => item.offsetParent !== null)!; return { inner: el.scrollTop, window: scrollY, innerMax: el.scrollHeight - el.clientHeight, windowMax: document.documentElement.scrollHeight - innerHeight }; });
const taipeiMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);

async function returnFromDetail(page: Page) {
  const link = backLink(page);
  await expect(link).toBeVisible();
  await link.click();
  await page.waitForURL((url) => !/^\/records\/[^/]+$/.test(url.pathname));
  await page.waitForLoadState("networkidle");
}

/** 點進明細：href 必須已帶出發頁網址；回傳明細網址。 */
async function enterDetail(page: Page, link: ReturnType<Page["locator"]>) {
  const origin = relative(page);
  const href = await link.getAttribute("href");
  expect(href).toBeTruthy();
  expectSameUrl(fromOf(href!)!, origin);
  await link.click();
  await page.waitForURL((url) => /^\/records\/[^/]+$/.test(url.pathname));
  await page.waitForLoadState("networkidle");
  await expect(backLink(page)).toBeVisible();
  return { origin, href: href! };
}

test.beforeAll(async ({ request }) => {
  mkdirSync(outDir, { recursive: true });
  const email = `f07-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "F07 驗證");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  ids.categoryId = settings.defaults.category!.categoryId;
  ids.paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  const base = { ledgerId, kind: "expense" as const, categoryId: ids.categoryId, paymentSourceId: ids.paymentSourceId, paymentMethod: "cash" as const, createdVia: "web" as const };
  // 列表分頁：120 筆（三頁）；同一天 60 筆，讓月曆當天明細超過一頁。
  await prisma.transaction.createMany({ data: Array.from({ length: 120 }, (_, index) => ({ ...base, title: `返回測試 ${String(index).padStart(3, "0")}`, amount: 10 + index, transactionDate: new Date(Date.UTC(2026, 8, 1 + (index % 28))) })) });
  await prisma.transaction.createMany({ data: Array.from({ length: 60 }, (_, index) => ({ ...base, title: `同日測試 ${String(index).padStart(2, "0")}`, amount: 5, transactionDate: new Date("2026-09-15") })) });
  // 刪除後原頁變空：51 筆，第 2 頁只剩 1 筆。
  await prisma.transaction.createMany({ data: Array.from({ length: 51 }, (_, index) => ({ ...base, title: `刪除測試 ${String(index).padStart(2, "0")}`, amount: 7, transactionDate: new Date(Date.UTC(2026, 6, 1 + (index % 28))) })) });
  await prisma.transaction.createMany({ data: ["修改測試 A", "修改測試 B", "修改測試 C"].map((title) => ({ ...base, title, amount: 30, transactionDate: new Date("2026-06-10") })) });
  ids.special = (await prisma.transaction.create({ data: { ...base, title: SPECIAL, amount: 100, transactionDate: new Date("2026-05-20") } })).id;
  ids.long = (await prisma.transaction.create({ data: { ...base, title: LONG_TITLE, amount: 1234, transactionDate: new Date("2026-04-02") } })).id;
  // 本月、未篩選也要有第 2 頁（主導覽前後條件相同的情境）：90 筆放在本月 1 日，第 2 頁超過 25 列。
  await prisma.transaction.createMany({ data: Array.from({ length: 90 }, (_, index) => ({ ...base, title: `本月測試 ${String(index).padStart(2, "0")}`, amount: 3, transactionDate: new Date(`${taipeiMonth()}-01`) })) });

  // 往來款：代墊付款產生往來，原消費退款時抵銷往來。
  const split = await request.post("/api/v1/split-payments", { data: { paymentTotal: 900, selfShare: 300, shares: [{ counterparty: { newName: "返回測試對象" }, amount: 600 }], title: "代墊晚餐", transactionDate: "2026-03-10", categoryId: ids.categoryId, paymentMethod: "cash", paymentSourceId: ids.paymentSourceId } });
  expect(split.status(), await split.text()).toBe(201);
  const splitBody = await split.json() as { transactionId: string; shares: { debtId: string }[] };
  ids.split = splitBody.transactionId;
  ids.debt = splitBody.shares[0]!.debtId;
  const refund = await request.post(`/api/v1/transactions/${ids.split}/refunds`, { data: { refundDate: "2026-03-11", amount: 100, selfAmount: 0, allocations: [{ debtId: ids.debt, amount: 100 }] } });
  expect(refund.status(), await refund.text()).toBe(201);

  // 固定與分期：本月一期已入帳。
  const month = taipeiMonth();
  const plan = await request.post("/api/v1/plans/fixed", { data: { name: "返回測試房租", plannedAmount: 800, categoryId: ids.categoryId, paymentSourceId: ids.paymentSourceId, paymentMethod: "cash", dayOfMonth: 1, startMonth: month, active: true } });
  expect(plan.status(), await plan.text()).toBe(201);
  const planId = (await plan.json() as { planId: string }).planId;
  const detail = await (await request.get(`/api/v1/plans/${planId}?throughMonth=${month}`)).json() as { periods: { sequence: number; periodMonth: string }[] };
  const period = detail.periods.find((item) => item.periodMonth === month)!;
  const posted = await request.post(`/api/v1/plans/${planId}/periods/${period.sequence}/post`, { data: {} });
  expect(posted.ok(), await posted.text()).toBe(true);
  ids.planTransaction = ((await posted.json()) as { transaction?: { transactionId: string }; transactionId?: string }).transaction?.transactionId ?? "";

  // 帳單對帳：補記一列。
  const uploaded = await request.post("/api/v1/statement-imports", { multipart: {
    paymentSourceId: ids.paymentSourceId,
    columnMapping: JSON.stringify({ date: "交易日", amount: "消費金額", description: "商店" }),
    file: { name: "f07.csv", mimeType: "text/csv", buffer: Buffer.from("交易日,消費金額,商店\n2026-02-15,450,返回測試書店\n") },
  } });
  expect(uploaded.status(), await uploaded.text()).toBe(201);
  ids.batch = (await uploaded.json() as { batchId: string }).batchId;
  const confirmed = await (await request.post(`/api/v1/statement-imports/${ids.batch}/confirm`)).json() as { rows: { rowId: string }[] };
  const backfilled = await request.post(`/api/v1/statement-imports/${ids.batch}/rows/${confirmed.rows[0]!.rowId}/backfill`, { data: { categoryId: ids.categoryId, title: "返回測試書店" } });
  expect(backfilled.status(), await backfilled.text()).toBe(201);
  ids.statementTransaction = (await backfilled.json() as { transaction: { transactionId: string } }).transaction.transactionId;
  state = await request.storageState();
});
test.beforeEach(async ({ context }) => { await context.addCookies(state.cookies); });
test.afterAll(async () => {
  writeFileSync(`${outDir}/results.json`, JSON.stringify(results, null, 2));
  await prisma.$disconnect();
});

test("第 2 頁捲到中段：返回、重新整理後返回，條件、頁次與捲動都相同，上一頁不回明細", async ({ page }) => {
  const measured: unknown[] = [];
  for (const size of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await visit(page, "/records?month=all&q=返回測試");
    // 上一輪同條件的暫存會把列表還原到第 2 頁；每輪從乾淨狀態開始。
    await page.evaluate(() => sessionStorage.clear());
    await visit(page, "/overview");
    await visit(page, "/records?month=all&q=返回測試");
    const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
    await pager.getByRole("button", { name: "下一頁", exact: true }).click();
    await expect(pager).toContainText("第 2 頁");
    await page.waitForLoadState("networkidle");
    const target = page.locator(".record-main a:visible").nth(25);
    await target.scrollIntoViewIfNeeded();
    const before = await scrollState(page);
    expect(before.inner + before.window).toBeGreaterThan(100);
    const listUrl = relative(page);
    const { href } = await enterDetail(page, target);

    await returnFromDetail(page);
    expectSameUrl(relative(page), listUrl);
    await expect(pager).toContainText("第 2 頁");
    await expect(page.locator(`.record-main a[href="${href}"]:visible`)).toBeVisible();
    await expect.poll(async () => { const now = await scrollState(page); return Math.abs(now.inner - before.inner) + Math.abs(now.window - before.window); }).toBeLessThan(3);
    const historyLength = await page.evaluate(() => history.length);
    await page.goBack();
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname).toBe("/records");
    await page.goForward();
    await page.waitForLoadState("networkidle");

    // 明細重新整理後再返回：同樣 replace＋暫存。
    await expect(pager).toContainText("第 2 頁");
    await enterDetail(page, page.locator(`.record-main a[href="${href}"]:visible`));
    await page.reload();
    await page.waitForLoadState("networkidle");
    expect(fromOf(page.url())).toBe(listUrl);
    await returnFromDetail(page);
    expectSameUrl(relative(page), listUrl);
    await expect(pager).toContainText("第 2 頁");
    await expect.poll(async () => { const now = await scrollState(page); return Math.abs(now.inner - before.inner) + Math.abs(now.window - before.window); }).toBeLessThan(3);
    measured.push({ width: size.width, before, historyLength });
    await page.screenshot({ path: `${outDir}/records-returned-${size.width}.png` });
  }
  results.listRestore = measured;
});

test("月曆：返回仍是月曆、同月份、同選取日期；當天第 2 頁進入後回第一頁，捲動限制在有效範圍", async ({ page }) => {
  await visit(page, "/records?view=calendar&month=2026-09");
  await page.locator('button.calendar-day[aria-label^=\"9月20日\"]:visible').click();
  await page.waitForLoadState("networkidle");
  const day = page.getByRole("region", { name: "當天紀錄" });
  const { origin } = await enterDetail(page, day.locator(".record-main a:visible").first());
  expect(new URL(origin, "http://x.invalid").searchParams.get("view")).toBe("calendar");
  await returnFromDetail(page);
  expectSameUrl(relative(page), "/records?view=calendar&month=2026-09");
  await expect(page.locator('button.calendar-day[aria-pressed="true"]:visible')).toHaveAttribute("aria-label", /^9月20日/);

  // 當天超過一頁：從第 2 頁進入，返回後當天明細回第 1 頁。
  await page.locator('button.calendar-day[aria-label^=\"9月15日\"]:visible').click();
  await page.waitForLoadState("networkidle");
  const dayPager = page.getByRole("navigation", { name: "當天紀錄分頁", exact: true });
  await dayPager.getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(dayPager).toContainText("第 2 頁");
  await page.waitForLoadState("networkidle");
  const deep = day.locator(".record-main a:visible").last();
  await deep.scrollIntoViewIfNeeded();
  await enterDetail(page, deep);
  // 一般返回：Next 的 Activity 保留同網址的頁面狀態，當天明細可能仍在第 2 頁；兩者都可接受。
  await returnFromDetail(page);
  await expect(page.locator('button.calendar-day[aria-pressed="true"]:visible')).toHaveAttribute("aria-label", /^9月15日/);
  const keptPage = (await dayPager.textContent())?.match(/第 (\d) 頁/)?.[1];
  expect(["1", "2"]).toContain(keptPage);
  // 明細重新整理後再返回：頁面狀態不在，只靠暫存還原，當天明細回第 1 頁。
  await page.locator('button.calendar-day[aria-label^=\"9月15日\"]:visible').click();
  await enterDetail(page, day.locator(".record-main a:visible").last());
  await page.reload();
  await page.waitForLoadState("networkidle");
  await returnFromDetail(page);
  await expect(page.locator('button.calendar-day[aria-pressed="true"]:visible')).toHaveAttribute("aria-label", /^9月15日/);
  await expect(dayPager).toContainText("第 1 頁");
  const after = await scrollState(page);
  expect(after.inner).toBeGreaterThanOrEqual(0);
  expect(after.inner).toBeLessThanOrEqual(Math.max(0, after.innerMax) + 1);
  expect(after.window).toBeLessThanOrEqual(Math.max(0, after.windowMax) + 1);
  await expect(page.locator(".notice-banner[role=alert]:visible, .form-error[role=alert]:visible")).toHaveCount(0);
  results.calendarOverflow = { keptPageOnPlainReturn: keptPage, afterReload: after };
});

test("修改後返回：改到不符合條件時該列消失、合計更新", async ({ page }) => {
  await visit(page, "/records?month=2026-06&q=修改測試");
  await expect(page.locator(".records-summary:visible")).toContainText("3 筆");
  // 列上沒有修改按鈕：點列進明細頁，再按明細頁的「修改」。
  await page.locator(".record-main a:visible", { hasText: "修改測試 B" }).first().click();
  await page.waitForURL((url) => /^\/records\/[^/]+$/.test(url.pathname));
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "修改", exact: true }).click();
  // 開始修改後網址不帶 edit 參數，from 保留。
  await expect.poll(() => new URL(page.url()).searchParams.get("edit")).toBeNull();
  expectSameUrl(fromOf(page.url())!, "/records?month=2026-06&q=修改測試");
  await page.getByLabel("項目", { exact: true }).fill("已改名");
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH");
  await page.getByRole("button", { name: "儲存", exact: true }).click();
  expect((await saved).status()).toBe(200);
  await returnFromDetail(page);
  expectSameUrl(relative(page), "/records?month=2026-06&q=修改測試");
  await expect(page.locator(".records-summary:visible")).toContainText("2 筆");
  await expect(page.locator(".record-main a:visible", { hasText: "修改測試 B" })).toHaveCount(0);
});

test("刪除後回原條件與頁次；原頁變空顯示既有提示；上一頁不出現已刪明細", async ({ page }) => {
  await visit(page, "/records?month=all&q=刪除測試");
  const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
  await pager.getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(pager).toContainText("第 2 頁");
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".record-row:visible")).toHaveCount(1);
  const { origin, href } = await enterDetail(page, page.locator(".record-main a:visible").first());
  const deletedPath = new URL(href, "http://x.invalid").pathname;
  await page.getByRole("button", { name: "刪除", exact: true }).click();
  await page.getByRole("button", { name: "確認刪除", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/records");
  await page.waitForLoadState("networkidle");
  expectSameUrl(relative(page), origin);
  await expect(page.getByText("此頁已沒有紀錄，請回第一頁查看。")).toBeVisible();
  await expect(page.locator(".records-summary:visible")).toContainText("50 筆");
  await page.goBack();
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).pathname).not.toBe(deletedPath);
  await expect(page.getByText("找不到")).toHaveCount(0);
});

test("返回目標驗證：直接開明細與不允許的 from 都回交易所在月份，不離開本站", async ({ page }) => {
  const id = ids.special;
  const invalid = [
    "https://evil.example/records", "//evil.example/records", "/\\evil.example", "/records\\..\\evil", "javascript:alert(1)",
    `/records/${id}`, "/records/", "/recordsx", "/%72ecords", "/%2F%2Fevil.example", "/api/v1/records", "/settings", "/analysis",
    "/balances/new", `/balances/${ids.debt}/edit`, "/records\n", "%zz", "",
  ];
  const checked: string[] = [];
  for (const from of [null, ...invalid]) {
    await visit(page, from === null ? `/records/${id}` : `/records/${id}?${new URLSearchParams({ from })}`);
    const link = backLink(page);
    await expect(link).toHaveAccessibleName("返回所有紀錄");
    expect(await link.getAttribute("href")).toBe("/records?month=2026-05");
    checked.push(from ?? "(direct)");
  }
  await returnFromDetail(page);
  expect(new URL(page.url()).origin).toBe("http://localhost:3170");
  expectSameUrl(relative(page), "/records?month=2026-05");
  results.rejectedFrom = checked;
});

test("自訂期間、記帳來源、分類、付款來源與特殊字元搜尋完整往返", async ({ page }) => {
  const params = new URLSearchParams({ from: "2026-05-01", to: "2026-05-31", categoryId: ids.categoryId, paymentSourceId: ids.paymentSourceId, channel: "web", q: SPECIAL });
  await visit(page, `/records?${params}`);
  await expect(page.locator(".record-main a:visible", { hasText: SPECIAL })).toHaveCount(1);
  const listUrl = relative(page);
  const { href } = await enterDetail(page, page.locator(".record-main a:visible", { hasText: SPECIAL }));
  const inner = new URL(fromOf(href)!, "http://x.invalid").searchParams;
  expect(inner.get("q")).toBe(SPECIAL);
  expect(inner.get("from")).toBe("2026-05-01");
  expect(inner.get("to")).toBe("2026-05-31");
  await returnFromDetail(page);
  expectSameUrl(relative(page), listUrl);
  expect(new URL(page.url()).searchParams.get("q")).toBe(SPECIAL);
  await expect(page.locator(".record-main a:visible", { hasText: SPECIAL })).toHaveCount(1);
});

test("新分頁直接開含 from 的明細：返回到驗證過的目標，不依賴上一頁；原分頁不受影響", async ({ page, context }) => {
  await visit(page, "/records?month=all&q=返回測試");
  const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
  await pager.getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(pager).toContainText("第 2 頁");
  await page.waitForLoadState("networkidle");
  const listUrl = relative(page);
  const href = await page.locator(".record-main a:visible").nth(3).getAttribute("href");
  const tab = await context.newPage();
  await visit(tab, href!);
  const tabHistory = await tab.evaluate(() => history.length);
  await returnFromDetail(tab);
  // replace：返回不新增歷史紀錄，也沒有呼叫上一頁（新分頁沒有本站上一頁可回）。
  expect(await tab.evaluate(() => history.length)).toBe(tabHistory);
  expectSameUrl(relative(tab), listUrl);
  // 新分頁沒有這組暫存，從第 1 頁開始；原分頁仍在第 2 頁。
  await expect(tab.getByRole("navigation", { name: "紀錄分頁", exact: true })).toContainText("第 1 頁");
  await tab.close();
  expectSameUrl(relative(page), listUrl);
  await expect(pager).toContainText("第 2 頁");
});

test("暫存被停用：返回仍保留網址條件，頁次回第一頁、不報錯", async ({ browser }) => {
  const context = await browser.newContext({ storageState: state });
  await context.addInitScript(() => { Object.defineProperty(window, "sessionStorage", { configurable: true, get() { throw new DOMException("denied", "SecurityError"); } }); });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await visit(page, "/records?month=all&q=返回測試");
  const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
  await pager.getByRole("button", { name: "下一頁", exact: true }).click();
  await expect(pager).toContainText("第 2 頁");
  await page.waitForLoadState("networkidle");
  const listUrl = relative(page);
  await enterDetail(page, page.locator(".record-main a:visible").nth(2));
  // 重新整理後頁面狀態不在，暫存又不能用：只保留網址條件，頁次回第一頁。
  await page.reload();
  await page.waitForLoadState("networkidle");
  await returnFromDetail(page);
  expectSameUrl(relative(page), listUrl);
  await expect(pager).toContainText("第 1 頁");
  await expect(page.locator(".notice-banner[role=alert]:visible, .form-error[role=alert]:visible")).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test("未儲存確認：取消留在明細；先離開只導覽一次，回來可恢復草稿", async ({ page }) => {
  await page.addInitScript(() => {
    const calls: { kind: string; from: string; to: string }[] = [];
    (window as unknown as { __nav: typeof calls }).__nav = calls;
    for (const kind of ["pushState", "replaceState"] as const) {
      const original = history[kind].bind(history);
      history[kind] = (data: unknown, unused: string, url?: string | URL | null) => { calls.push({ kind, from: location.pathname, to: url ? new URL(String(url), location.href).pathname : location.pathname }); return original(data, unused, url); };
    }
  });
  await visit(page, "/records?month=2026-05");
  const listUrl = relative(page);
  await enterDetail(page, page.locator(".record-main a:visible", { hasText: SPECIAL }));
  const detailPath = new URL(page.url()).pathname;
  const historyBefore = await page.evaluate(() => history.length);
  const section = page.getByRole("region", { name: "收支明細" });
  await section.getByRole("button", { name: "修改", exact: true }).click();
  await section.getByRole("textbox", { name: "金額", exact: true }).fill("999");
  await backLink(page).click();
  await expect(page.getByRole("dialog", { name: "還有尚未儲存的修改" })).toBeVisible();
  await page.getByRole("button", { name: "留下繼續編輯", exact: true }).click();
  expect(new URL(page.url()).pathname).toBe(detailPath);
  await expect(section.getByRole("textbox", { name: "金額", exact: true })).toHaveValue("999");

  await page.evaluate(() => { (window as unknown as { __nav: unknown[] }).__nav.length = 0; });
  await backLink(page).click();
  await page.getByRole("button", { name: "先離開", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/records");
  await page.waitForLoadState("networkidle");
  expectSameUrl(relative(page), listUrl);
  const calls = await page.evaluate(() => (window as unknown as { __nav: { kind: string; from: string; to: string }[] }).__nav);
  const leaving = calls.filter((call) => call.from === detailPath && call.to === "/records");
  expect(leaving).toHaveLength(1);
  expect(leaving[0]!.kind).toBe("replaceState");
  expect(calls.filter((call) => call.kind === "pushState")).toHaveLength(0);
  expect(await page.evaluate(() => history.length)).toBe(historyBefore);
  results.unsavedLeave = { calls, historyBefore };

  await enterDetail(page, page.locator(".record-main a:visible", { hasText: SPECIAL }));
  await expect(page.getByText("已恢復這個分頁中尚未儲存的修改，確認後可繼續儲存或取消。")).toBeVisible();
  await expect(section.getByRole("textbox", { name: "金額", exact: true })).toHaveValue("999");
  await section.getByRole("button", { name: "取消", exact: true }).click();
});

test("載入中、載入失敗與不存在的明細都有可用的返回入口", async ({ page }) => {
  let release: () => void = () => {};
  await page.route(`**/api/v1/transactions/${ids.long}`, async (route) => { await new Promise<void>((resolve) => { release = resolve; }); await route.continue(); });
  await page.goto(`/records/${ids.long}?${new URLSearchParams({ from: "/records?month=all" })}`);
  await expect(page.getByText("載入交易明細中…")).toBeVisible();
  await expect(backLink(page)).toHaveAttribute("href", "/records?month=all");
  release();
  await page.unroute(`**/api/v1/transactions/${ids.long}`);

  await page.route(`**/api/v1/transactions/${ids.long}`, (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "SERVICE_UNAVAILABLE", message: "暫時無法讀取" } }) }));
  await visit(page, `/records/${ids.long}`);
  await expect(page.locator("p.form-error[role=alert]")).toBeVisible();
  await expect(backLink(page)).toHaveAttribute("href", "/records");
  await page.unroute(`**/api/v1/transactions/${ids.long}`);

  await visit(page, `/records/${randomUUID()}`);
  await expect(page.locator("p.form-error[role=alert]")).toBeVisible();
  await expect(backLink(page)).toHaveAccessibleName("返回所有紀錄");
  await returnFromDetail(page);
  expect(new URL(page.url()).pathname).toBe("/records");
});

test("每個入口的返回網址：交易列、退款列、月曆當天列、修改、總覽、往來款、固定與分期、帳單對帳", async ({ page }) => {
  const report: Record<string, string> = {};
  const roundTrip = async (name: string, start: string, link: (page: Page) => ReturnType<Page["locator"]>, label: string, expected?: string, prepare?: (page: Page) => Promise<void>) => {
    await visit(page, start);
    await prepare?.(page);
    const origin = relative(page);
    const { href } = await enterDetail(page, link(page).first());
    await expect(backLink(page)).toHaveAccessibleName(`返回${label}`);
    await returnFromDetail(page);
    expectSameUrl(relative(page), expected ?? origin);
    report[name] = fromOf(href)!;
  };
  await roundTrip("transaction-row", "/records?month=2026-05", (p) => p.locator(".record-main a:visible", { hasText: SPECIAL }), "所有紀錄");
  await roundTrip("refund-row", "/records?month=2026-03", (p) => p.locator(".record-main a:visible", { hasText: "退款・代墊晚餐" }), "所有紀錄");
  await roundTrip("calendar-day-row", "/records?view=calendar&month=2026-05", (p) => p.getByRole("region", { name: "當天紀錄" }).locator(".record-main a:visible", { hasText: SPECIAL }), "所有紀錄", "/records?view=calendar&month=2026-05", async (p) => { await p.locator('button.calendar-day[aria-label^=\"5月20日\"]:visible').click(); await p.waitForLoadState("networkidle"); });
  await roundTrip("overview-recent", "/overview?month=2026-05", (p) => p.locator(`a.record-row[href^="/records/${ids.special}?"]:visible`), "本月總覽");
  await roundTrip("balances-source", `/balances/${ids.debt}`, (p) => p.getByRole("link", { name: "回到原付款", exact: true }), "往來款");
  await roundTrip("balances-refund-offset", `/balances/${ids.debt}`, (p) => p.locator(".debt-offsets a:visible"), "往來款");
  await roundTrip("scheduled", "/scheduled", (p) => p.locator(".plan-period-link:visible"), "固定與分期");
  await roundTrip("reconcile", `/reconcile?batch=${ids.batch}`, (p) => p.locator(".statement-row-link:visible"), "帳單對帳");

  // 列上沒有修改按鈕：點列進明細頁再按「修改」，返回目標仍是原列表。
  await visit(page, "/records?month=2026-05");
  await page.locator(".record-main a:visible", { hasText: SPECIAL }).first().click();
  await page.waitForURL((url) => /^\/records\/[^/]+$/.test(url.pathname));
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "修改", exact: true }).click();
  expectSameUrl(fromOf(page.url())!, "/records?month=2026-05");
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await returnFromDetail(page);
  expectSameUrl(relative(page), "/records?month=2026-05");
  report.edit = "/records?month=2026-05";
  results.entries = report;
});

const combos = [["sage", "light"], ["sage", "dark"], ["blue", "light"], ["blue", "dark"]] as const;
// 1024 為寬螢幕觸控（平板橫向）：返回連結在所有寬度都要至少 44px 高。
const sizes = [{ width: 1440, height: 1000, touch: false }, { width: 1024, height: 768, touch: true }, { width: 390, height: 844, touch: true }, { width: 320, height: 720, touch: true }] as const;

for (const combo of combos) {
  test(`返回連結截圖、對比、觸控尺寸與焦點：${combo.join("／")}`, async ({ browser }) => {
    const measured: unknown[] = [];
    for (const size of sizes) {
      const touch = size.touch;
      const context = await browser.newContext({ storageState: state, viewport: { width: size.width, height: size.height }, isMobile: touch, hasTouch: touch, colorScheme: combo[1], reducedMotion: "reduce" });
      await context.addInitScript((palette) => { try { localStorage.setItem("ledger-palette", palette); } catch { /* 無儲存時維持預設 */ } }, combo[0]);
      const page = await context.newPage();
      if (touch) expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      for (const [id, title] of [[ids.special, SPECIAL], [ids.long, LONG_TITLE]] as const) {
      await visit(page, `/records/${id}?${new URLSearchParams({ from: "/records?month=all" })}`);
      await expect(page.locator("html")).toHaveAttribute("data-ledger-palette", combo[0]);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      const check = await page.evaluate(() => {
        const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
        const backdrop = (start: Element | null) => { for (let el = start; el; el = el.parentElement) { const bg = parse(getComputedStyle(el).backgroundColor); if (bg.length >= 3 && (bg[3] ?? 1) >= 1) return bg; } return [255, 255, 255]; };
        const lum = (c: number[]) => c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
        const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
        const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((item) => item.offsetParent !== null)!;
        const link = visible(".transaction-back-link");
        const title = visible(".transaction-page h1");
        const a = link.getBoundingClientRect();
        const b = title.getBoundingClientRect();
        const overlap = !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        return { ratio: ratio(parse(getComputedStyle(link).color), backdrop(link)), height: a.height, link: [a.left, a.top, a.right, a.bottom].map(Math.round), title: [b.left, b.top, b.right, b.bottom].map(Math.round), overlap, overflow: document.documentElement.scrollWidth > window.innerWidth, scrollWidth: document.documentElement.scrollWidth, wide: [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => el.offsetParent !== null && el.getBoundingClientRect().right > window.innerWidth + 0.5).slice(0, 6).map((el) => `${el.tagName}:${(el.textContent ?? "").slice(0, 40)}:${el.closest("section,form,div[class]")?.className}:${Math.round(el.getBoundingClientRect().right)}`) };
      });
      expect(check.ratio).toBeGreaterThanOrEqual(4.5);
      expect(check.overlap, `${size.width}: ${JSON.stringify(check)}`).toBe(false);
      expect(check.overflow, `${size.width}: ${JSON.stringify(check)}`).toBe(false);
      expect(check.height, `${size.width}: ${JSON.stringify(check)}`).toBeGreaterThanOrEqual(44);
      // 鍵盤可到達，且有焦點樣式。
      let focused = false;
      for (let index = 0; index < 30 && !focused; index++) {
        await page.keyboard.press("Tab");
        focused = await page.evaluate(() => document.activeElement?.classList.contains("transaction-back-link") ?? false);
      }
      expect(focused).toBe(true);
      const focusStyle = await page.evaluate(() => { const style = getComputedStyle(document.activeElement!); return { outline: `${style.outlineStyle} ${style.outlineWidth}`, shadow: style.boxShadow, focusVisible: document.activeElement!.matches(":focus-visible") }; });
      expect(focusStyle.focusVisible).toBe(true);
      expect(focusStyle.outline.startsWith("none") && focusStyle.shadow === "none").toBe(false);
      measured.push({ width: size.width, touch, variant: title === LONG_TITLE ? "long" : "short", ...check, wide: undefined, focusStyle });
      if (combo[0] === "sage") await page.screenshot({ path: `${outDir}/detail-${size.width}-${combo[1]}${title === LONG_TITLE ? "" : "-short"}.png` });
      }
      await context.close();
    }
    results[`back-link-${combo.join("-")}`] = measured;
  });
}

test("主導覽是重新開始：桌面與手機、多種條件、連續兩次，不沿用舊條件也不寫回網址", async ({ browser }) => {
  const month = taipeiMonth();
  const report: unknown[] = [];
  const conditions: { name: string; setup: (page: Page) => Promise<void> }[] = [
    // 使用者回報的路徑：在畫面上搜尋並切換月份（網址由 replaceState 更新）。
    { name: "ui-search-month", setup: async (page) => {
      await visit(page, "/records");
      await page.locator("#record-search:visible").fill("返回測試");
      for (let index = 0; index < 2; index++) await page.getByRole("button", { name: "上一個月", exact: true }).click();
      await page.waitForLoadState("networkidle");
      await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe("2026-09");
    } },
    { name: "channel-period-page2", setup: async (page) => {
      await visit(page, "/records?from=2026-09-01&to=2026-09-30&channel=web&q=返回測試");
      const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
      await pager.getByRole("button", { name: "下一頁", exact: true }).click();
      await expect(pager).toContainText("第 2 頁");
      await page.waitForLoadState("networkidle");
    } },
    { name: "calendar", setup: async (page) => {
      await visit(page, "/records?view=calendar&month=2026-09");
      await page.locator('button.calendar-day[aria-label^="9月20日"]:visible').click();
      await page.waitForLoadState("networkidle");
    } },
  ];
  for (const mobile of [false, true]) {
    const context = await browser.newContext({ storageState: state, viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile });
    const page = await context.newPage();
    const nav = mobile ? page.getByRole("navigation", { name: "主要導覽" }).getByRole("link", { name: "紀錄", exact: true }).filter({ visible: true })
      : page.getByRole("complementary", { name: "桌面導覽側欄" }).getByRole("link", { name: "所有紀錄", exact: true });
    for (const condition of conditions) {
      for (let round = 1; round <= 2; round++) {
        await condition.setup(page);
        const scope = condition.name === "calendar" ? page.getByRole("region", { name: "當天紀錄" }) : page.locator("main");
        await enterDetail(page, scope.locator(".record-main a:visible").first());
        await nav.first().click();
        await page.waitForURL((url) => url.pathname === "/records");
        await page.waitForTimeout(2000);
        const seen = await page.evaluate(() => ({
          params: [...new URL(location.href).searchParams].map(([key, value]) => `${key}=${value}`).join("&"),
          search: [...document.querySelectorAll<HTMLInputElement>("#record-search")].find((input) => input.offsetParent !== null)?.value,
          listView: String([...document.querySelectorAll<HTMLElement>(".view-toggle")].find((toggle) => toggle.offsetParent !== null)?.querySelector<HTMLInputElement>("input[value=list]")?.checked ?? null),
          pager: [...document.querySelectorAll<HTMLElement>(".records-pagination [role=status]")].find((item) => item.offsetParent !== null)?.textContent ?? null,
        }));
        expect(seen, `${mobile ? "手機" : "桌面"} ${condition.name} 第 ${round} 次`).toEqual({ params: `month=${month}`, search: "", listView: "true", pager: seen.pager === null ? null : expect.stringContaining("第 1 頁") });
        await expect(page.getByTestId("record-filter-chip").filter({ visible: true })).toHaveCount(1);
        report.push({ mobile, condition: condition.name, round, ...seen });
      }
    }
    // 重新開始之後，明細返回仍回原情境；瀏覽器上一頁仍可回到明細前的列表。
    await visit(page, "/records?month=all&q=返回測試");
    const listUrl = relative(page);
    await enterDetail(page, page.locator(".record-main a:visible").nth(1));
    await returnFromDetail(page);
    expectSameUrl(relative(page), listUrl);
    await expect(page.locator("#record-search:visible")).toHaveValue("返回測試");
    await context.close();
  }
  results.mainNavigationReset = report;
});

/** 目前可見的工作區狀態：網址、搜尋欄、條件標籤、檢視、分頁、合計與清單第一列。 */
const workspaceState = (page: Page) => page.evaluate(() => {
  const visible = <T extends HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)].find((item) => item.offsetParent !== null);
  return {
    params: [...new URL(location.href).searchParams].map(([key, value]) => `${key}=${value}`).join("&"),
    search: visible<HTMLInputElement>("#record-search")?.value,
    chips: [...document.querySelectorAll<HTMLElement>("[data-testid=record-filter-chip]")].filter((item) => item.offsetParent !== null).map((item) => item.textContent),
    listView: String([...document.querySelectorAll<HTMLElement>(".view-toggle")].find((toggle) => toggle.offsetParent !== null)?.querySelector<HTMLInputElement>("input[value=list]")?.checked ?? null),
    pager: visible(".records-pagination [role=status]")?.textContent ?? null,
    summary: visible(".records-summary [aria-live]")?.textContent ?? "",
    firstRow: visible(".record-main a")?.textContent ?? "",
  };
});
const navLink = (page: Page, mobile: boolean) => (mobile ? page.getByRole("navigation", { name: "主要導覽" }).getByRole("link", { name: "紀錄", exact: true })
  : page.getByRole("complementary", { name: "桌面導覽側欄" }).getByRole("link", { name: "所有紀錄", exact: true })).filter({ visible: true }).first();
const newDeviceContext = (browser: Browser, mobile: boolean) => browser.newContext({ storageState: state, viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile });

test("主導覽前後條件相同：本月第 2 頁 → 明細 → 主導覽回第 1 頁；明細返回、重新整理後返回與上一頁／下一頁仍保留第 2 頁", async ({ browser }) => {
  const month = taipeiMonth();
  const report: unknown[] = [];
  for (const mobile of [false, true]) {
    const context = await newDeviceContext(browser, mobile);
    const page = await context.newPage();
    const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
    const toPage2 = async () => {
      await visit(page, "/records");
      await expect.poll(() => relative(page)).toBe(`/records?month=${month}`);
      await pager.getByRole("button", { name: "下一頁", exact: true }).click();
      await expect(pager).toContainText("第 2 頁");
      await page.waitForLoadState("networkidle");
    };
    const label = (round: number) => `${mobile ? "手機" : "桌面"} 第 ${round} 次`;
    // 第 1 頁的參考狀態，用來比對主導覽後的清單、合計與標籤。
    await visit(page, `/records?month=${month}`);
    const firstPage = await workspaceState(page);
    expect(firstPage.firstRow).not.toBe("");
    for (let round = 1; round <= 2; round++) {
      await toPage2();
      expect((await workspaceState(page)).firstRow).not.toBe(firstPage.firstRow);
      await enterDetail(page, page.locator(".record-main a:visible").nth(3));
      await navLink(page, mobile).click();
      await page.waitForURL((url) => url.pathname === "/records");
      await page.waitForTimeout(2000);
      const seen = await workspaceState(page);
      expect(seen, label(round)).toEqual({ ...firstPage, pager: expect.stringContaining("第 1 頁") });
      const top = await scrollState(page);
      expect(top.inner).toBe(0);
      report.push({ mobile, round, case: "nav-after-detail", ...seen, top });
    }

    // 相反要求：同一個本月第 2 頁，從明細按產品內「返回所有紀錄」必須仍回第 2 頁與原位置。
    await toPage2();
    const target = page.locator(".record-main a:visible").nth(25);
    await target.scrollIntoViewIfNeeded();
    const before = await scrollState(page);
    expect(before.inner + before.window).toBeGreaterThan(100);
    const listUrl = relative(page);
    const { href } = await enterDetail(page, target);
    await returnFromDetail(page);
    expectSameUrl(relative(page), listUrl);
    await expect(pager).toContainText("第 2 頁");
    const near = async () => { const now = await scrollState(page); return Math.abs(now.inner - before.inner) + Math.abs(now.window - before.window); };
    await expect.poll(near).toBeLessThan(3);
    // 明細重新整理後返回：只靠暫存，仍回第 2 頁與原位置。
    await enterDetail(page, page.locator(`.record-main a[href="${href}"]:visible`));
    await page.reload();
    await page.waitForLoadState("networkidle");
    await returnFromDetail(page);
    expectSameUrl(relative(page), listUrl);
    await expect(pager).toContainText("第 2 頁");
    await expect.poll(near).toBeLessThan(3);
    // 瀏覽器上一頁／下一頁：返回是 replace，上一頁不回明細；前進後仍是第 2 頁。
    await page.goBack();
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname).toBe("/records");
    await page.goForward();
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).pathname).toBe("/records");
    await expect(pager).toContainText("第 2 頁");
    report.push({ mobile, case: "detail-return-keeps-page2", before });
    await page.screenshot({ path: `${outDir}/main-navigation-default-page-${mobile ? 390 : 1440}.png` });
    await context.close();
  }
  results.mainNavigationDefaultPage = report;
});

test("留在所有紀錄頁直接點主導覽：清除畫面上的搜尋、月份、來源、自訂期間與月曆選日，回本月且 UI／網址／合計一致", async ({ browser }) => {
  const month = taipeiMonth();
  const report: unknown[] = [];
  const conditions: { name: string; setup: (page: Page) => Promise<void> }[] = [
    // 第 11.2 節回報路徑：只在畫面上改搜尋與月份（replaceState），伺服器參數仍是空的。
    { name: "ui-search-month", setup: async (page) => {
      await page.locator("#record-search:visible").fill("Same page search");
      for (let index = 0; index < 2; index++) await page.getByRole("button", { name: "上一個月", exact: true }).click();
      await page.waitForLoadState("networkidle");
      await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("Same page search");
      await expect.poll(() => new URL(page.url()).searchParams.get("month")).not.toBe(month);
    } },
    { name: "period-channel-page2", setup: async (page) => {
      await visit(page, "/records?from=2026-09-01&to=2026-09-30&q=返回測試");
      // 記帳來源在畫面上改，只走 replaceState。
      const toggle = page.locator(".records-filter-toggle:visible");
      if (await toggle.count()) await toggle.click();
      await page.locator("#record-channel:visible").click();
      await page.getByRole("option", { name: "網站", exact: true }).click();
      await expect.poll(() => new URL(page.url()).searchParams.get("channel")).toBe("web");
      const pager = page.getByRole("navigation", { name: "紀錄分頁", exact: true });
      await pager.getByRole("button", { name: "下一頁", exact: true }).click();
      await expect(pager).toContainText("第 2 頁");
      await page.waitForLoadState("networkidle");
    } },
    { name: "calendar-day", setup: async (page) => {
      await page.locator(".view-toggle:visible").getByText("月曆", { exact: true }).click();
      await page.getByRole("button", { name: "上一個月", exact: true }).click();
      await page.waitForLoadState("networkidle");
      await page.locator("button.calendar-day:visible").nth(10).click();
      await page.waitForLoadState("networkidle");
      await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBe("calendar");
    } },
  ];
  for (const mobile of [false, true]) {
    const context = await newDeviceContext(browser, mobile);
    const page = await context.newPage();
    await visit(page, `/records?month=${month}`);
    const fresh = await workspaceState(page);
    for (const condition of conditions) {
      for (let round = 1; round <= 2; round++) {
        // 每輪從其他頁經主導覽進入（伺服器參數為空），再在同一頁改條件。
        await visit(page, "/overview");
        await navLink(page, mobile).click();
        await page.waitForURL((url) => url.pathname === "/records");
        await page.waitForLoadState("networkidle");
        await condition.setup(page);
        const changed = await workspaceState(page);
        expect(changed.params).not.toBe(`month=${month}`);
        await navLink(page, mobile).click();
        await page.waitForTimeout(2000);
        const seen = await workspaceState(page);
        expect(seen, `${mobile ? "手機" : "桌面"} ${condition.name} 第 ${round} 次`).toEqual({ ...fresh, pager: fresh.pager === null ? null : expect.stringContaining("第 1 頁") });
        expect(new URL(page.url()).pathname).toBe("/records");
        report.push({ mobile, condition: condition.name, round, changed: changed.params, ...seen });
      }
    }
    // 重新開始後，從明細返回仍回原條件。
    await visit(page, "/records?month=all&q=返回測試");
    const listUrl = relative(page);
    await enterDetail(page, page.locator(".record-main a:visible").nth(1));
    await returnFromDetail(page);
    expectSameUrl(relative(page), listUrl);
    await expect(page.locator("#record-search:visible")).toHaveValue("返回測試");
    await page.screenshot({ path: `${outDir}/same-page-navigation-${mobile ? 390 : 1440}.png` });
    await context.close();
  }
  results.samePageNavigation = report;
});
