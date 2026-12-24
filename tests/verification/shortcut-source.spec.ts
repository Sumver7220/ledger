import { expect, type APIRequestContext, type Page, type Request } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";
import { newTestContext, test } from "./support/test";

// F06：BDD 之外的必要情境（規格第 6 節）——非網站來源、換來源重設分頁、網址正規化、
// 月曆與當天明細、非台北時區的記下時間，以及各尺寸／配色的截圖與標記對比。
const outDir = "test-results/verification/f06";
const MONTH = "2026-08";
type Records = Schemas["RecordsPage"];

let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
const ids = { refunded: "", web: "", midnight: "", lastYear: "" };
const results: Record<string, unknown> = {};

const records = async (request: APIRequestContext, query: string) => {
  const response = await request.get(`/api/v1/records?${query}`);
  expect(response.status()).toBe(200);
  return await response.json() as Records;
};
const visit = async (page: Page, path: string) => { await page.goto(path); await page.waitForLoadState("networkidle"); };
const urlParams = (page: Page) => new URL(page.url()).searchParams;
const chipTexts = async (page: Page) => (await page.getByTestId("record-filter-chip").allTextContents()).map((text) => text.trim());
const lastRecordsRequest = (requests: Request[]) => new URL(requests.filter((item) => new URL(item.url()).pathname === "/api/v1/records").at(-1)!.url()).searchParams;

async function chooseChannel(page: Page, label: string) {
  const advanced = page.locator("#record-advanced-filters");
  if (await advanced.getAttribute("data-open") === "false" && !(await page.locator("#record-channel").isVisible())) await page.getByRole("button", { name: /^篩選/ }).click();
  await page.locator("#record-channel").click();
  await page.getByRole("option", { name: label, exact: true }).click();
  await page.waitForLoadState("networkidle");
}

test.beforeAll(async ({ request }) => {
  mkdirSync(outDir, { recursive: true });
  const email = `f06-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "F06 驗證");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  const categoryId = settings.defaults.category!.categoryId;
  const paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  const base = { ledgerId, kind: "expense" as const, categoryId, paymentSourceId, paymentMethod: "cash" as const };
  // 60 筆捷徑（超過一頁 50 筆），網站 3 筆，固定／分期／帳單匯入／資料匯入各 1 筆。
  await prisma.transaction.createMany({ data: Array.from({ length: 60 }, (_, index) => ({ ...base, title: `捷徑消費 ${String(index + 1).padStart(2, "0")}`, amount: 10, createdVia: "shortcut" as const, transactionDate: new Date(Date.UTC(2026, 7, 1 + (index % 28))) })) });
  for (const [title, createdVia] of [["網站一", "web"], ["網站二", "web"], ["網站三", "web"], ["固定房租", "fixed_plan"], ["分期手機", "installment_plan"], ["帳單補記", "csv"], ["匯入舊帳", "data_import"]] as const) {
    const created = await prisma.transaction.create({ data: { ...base, title, amount: 100, createdVia, transactionDate: new Date("2026-08-12") } });
    if (title === "網站一") ids.web = created.id;
  }
  const refunded = await prisma.transaction.findFirstOrThrow({ where: { ledgerId, title: "捷徑消費 10" } });
  ids.refunded = refunded.id;
  // 在網站替捷徑交易退款：依原交易來源歸類。
  const refund = await request.post(`/api/v1/transactions/${refunded.id}/refunds`, { data: { refundDate: "2026-08-20", amount: 4 } });
  expect(refund.status(), await refund.text()).toBe(201);
  // 記下時間的時區與跨年：UTC 前一天 16:30 在台北是隔天 00:30；台北 2025/12/31 23:59。
  ids.midnight = (await prisma.transaction.create({ data: { ...base, title: "台北凌晨", amount: 1, createdVia: "shortcut", transactionDate: new Date("2026-07-10"), createdAt: new Date("2026-07-09T16:30:00.000Z") } })).id;
  ids.lastYear = (await prisma.transaction.create({ data: { ...base, title: "去年最後一分鐘", amount: 1, createdVia: "shortcut", transactionDate: new Date("2025-12-31"), createdAt: new Date("2025-12-31T15:59:00.000Z") } })).id;
  state = await request.storageState();
});
test.beforeEach(async ({ context }) => { await context.addCookies(state.cookies); });
test.afterAll(async () => {
  writeFileSync(`${outDir}/results.json`, JSON.stringify(results, null, 2));
  await prisma.$disconnect();
});

test("網站只代表 web；固定、分期與匯入只在全部出現", async ({ page }) => {
  const all = await records(page.request, `month=${MONTH}`);
  const web = await records(page.request, `month=${MONTH}&channel=web`);
  const shortcut = await records(page.request, `month=${MONTH}&channel=shortcut`);
  const titles = (data: Records) => data.items.filter((item) => item.transaction).map((item) => item.transaction!.title).sort();
  expect(all.count).toBe(60 + 7 + 1);
  expect(titles(web)).toEqual(["網站一", "網站二", "網站三"].sort());
  expect(web.totals.expense).toBe(300);
  for (const title of ["固定房租", "分期手機", "帳單補記", "匯入舊帳"]) {
    expect(titles(web)).not.toContain(title);
    expect(titles(shortcut)).not.toContain(title);
  }
  // 退款依原交易（捷徑）歸類：出現在捷徑結果，並從捷徑的淨支出扣掉。
  expect(shortcut.count).toBe(61);
  expect(shortcut.items.some((item) => item.refund?.transactionId === ids.refunded) || shortcut.nextCursor).toBeTruthy();
  expect(shortcut.totals.expense).toBe(600 - 4);
  expect(web.items.some((item) => item.refund)).toBe(false);

  await visit(page, `/records?month=${MONTH}`);
  for (const title of ["固定房租", "分期手機", "帳單補記", "匯入舊帳", "網站一"]) {
    await expect(page.locator("article.record-row").filter({ has: page.getByRole("link", { name: title, exact: true }) }).locator(".record-source")).toHaveCount(0);
  }
  await visit(page, `/records/${(await prisma.transaction.findFirstOrThrow({ where: { title: "固定房租", ledger: { id: (await prisma.transaction.findUniqueOrThrow({ where: { id: ids.web } })).ledgerId } } })).id}`);
  await expect(page.locator(".transaction-meta dt", { hasText: /^來源$/ }).locator("+ dd")).toHaveText("固定支出");
  results.channels = { all: all.count, web: web.count, shortcut: shortcut.count, shortcutExpense: shortcut.totals.expense };
});

test("換來源或移除來源回到第一頁，不沿用舊 cursor", async ({ page }) => {
  const requests: Request[] = [];
  page.on("request", (request) => requests.push(request));
  await visit(page, `/records?month=${MONTH}&q=消費`);
  await page.getByRole("navigation", { name: "紀錄分頁" }).getByRole("button", { name: "下一頁" }).click();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("navigation", { name: "紀錄分頁" }).getByRole("status")).toHaveText(/第 2 頁/);
  expect(lastRecordsRequest(requests).get("cursor")).toBeTruthy();

  await chooseChannel(page, "iPhone 捷徑");
  let last = lastRecordsRequest(requests);
  expect(last.get("channel")).toBe("shortcut");
  expect(last.get("cursor")).toBeNull();
  expect(last.get("q")).toBe("消費");
  await expect(page.getByRole("navigation", { name: "紀錄分頁" }).getByRole("status")).toHaveText(/第 1 頁/);
  expect(urlParams(page).get("channel")).toBe("shortcut");
  expect(urlParams(page).get("q")).toBe("消費");
  await expect(page.getByText("退款依原交易來源歸類", { exact: true })).toBeVisible();

  await page.getByRole("navigation", { name: "紀錄分頁" }).getByRole("button", { name: "下一頁" }).click();
  await page.waitForLoadState("networkidle");
  expect(lastRecordsRequest(requests).get("cursor")).toBeTruthy();
  await page.getByRole("button", { name: "移除記帳來源條件" }).click();
  await page.waitForLoadState("networkidle");
  last = lastRecordsRequest(requests);
  expect(last.get("channel")).toBeNull();
  expect(last.get("cursor")).toBeNull();
  expect(urlParams(page).get("channel")).toBeNull();
  expect(urlParams(page).get("q")).toBe("消費");
  await expect(page.getByText("退款依原交易來源歸類", { exact: true })).toHaveCount(0);
  expect(await chipTexts(page)).not.toContain("iPhone 捷徑");
});

test("網址帶前端不提供或無效的來源時視為全部，保留其他條件", async ({ page }) => {
  for (const value of ["csv", "fixed_plan", "garbage"]) {
    const requests: Request[] = [];
    page.on("request", (request) => requests.push(request));
    await visit(page, `/records?month=${MONTH}&channel=${value}&q=網站&recordType=expense`);
    // 不出現「篩選條件不正確」等紀錄錯誤（Next 的路由播報也是 role=alert，所以只看紀錄區）。
    await expect(page.locator(".records-error")).toHaveCount(0);
    const sent = lastRecordsRequest(requests);
    expect(sent.get("channel")).toBeNull();
    expect(sent.get("q")).toBe("網站");
    await expect.poll(() => urlParams(page).get("channel")).toBeNull();
    expect(urlParams(page).get("month")).toBe(MONTH);
    expect(urlParams(page).get("q")).toBe("網站");
    expect(urlParams(page).get("recordType")).toBe("expense");
    expect(await chipTexts(page)).toEqual(["2026 年 8 月", "支出", "「網站」"]);
    page.removeAllListeners("request");
  }
});

test("清除條件一併清除來源並同步網址", async ({ page }) => {
  await visit(page, `/records?month=${MONTH}&channel=web&q=沒有這筆`);
  await expect(page.getByRole("heading", { name: "沒有符合條件的紀錄" })).toBeVisible();
  await page.getByRole("button", { name: "清除條件" }).click();
  await page.waitForLoadState("networkidle");
  expect(urlParams(page).get("channel")).toBeNull();
  expect(urlParams(page).get("q")).toBeNull();
  expect(await chipTexts(page)).toEqual([]);
});

test("月曆：每日合計依來源計算，當天明細有標記，日期格沒有", async ({ page }) => {
  await visit(page, `/records?month=${MONTH}&view=calendar&channel=shortcut`);
  const api = await records(page.request, `month=${MONTH}&channel=shortcut`);
  const day = api.days!.find((item) => item.date === "2026-08-20")!;
  // 8/20 有兩筆捷徑（index 19、47）共 20，退款 4 → 淨支出 16。
  expect(day.expense).toBe(16);
  await expect(page.locator(".calendar-day .record-source")).toHaveCount(0);
  await page.getByRole("group", { name: "2026 年 8 月月曆" }).getByRole("button", { name: /^8月20日，/ }).click();
  await page.waitForLoadState("networkidle");
  const detail = page.getByRole("region", { name: "當天紀錄" });
  await expect(detail.locator("article.record-row .record-source")).toHaveCount(2);
  await expect(detail.getByRole("link", { name: "退款・捷徑消費 10", exact: true })).toBeVisible();
  expect(urlParams(page).get("channel")).toBe("shortcut");
  await page.getByRole("radiogroup", { name: "檢視方式" }).getByText("列表", { exact: true }).click();
  await page.waitForLoadState("networkidle");
  expect(urlParams(page).get("channel")).toBe("shortcut");
  results.calendar = { "2026-08-20": day };
});

test("瀏覽器不在台北時區時，記下時間仍以台北顯示", async ({ browser }) => {
  for (const timezoneId of ["America/Los_Angeles", "UTC"]) {
    const context = await newTestContext(browser, { timezoneId, storageState: state });
    const page = await context.newPage();
    await visit(page, `/records/${ids.midnight}`);
    const time = page.locator(".transaction-meta dt", { hasText: /^記下時間$/ }).locator("+ dd time");
    await expect(time).toHaveText("7/10 00:30");
    await expect(time).toHaveAttribute("datetime", "2026-07-09T16:30:00.000Z");
    await expect(page.locator(".transaction-meta dt", { hasText: /^來源$/ }).locator("+ dd")).toHaveText("iPhone 捷徑");
    await visit(page, `/records/${ids.lastYear}`);
    await expect(time).toHaveText("2025/12/31 23:59");
    await context.close();
  }
});

test("網站修改捷徑交易後 channel 與 createdAt 原值不變", async ({ page }) => {
  type Detail = { title: string; channel: string; createdAt: string; version: number };
  const before = await (await page.request.get(`/api/v1/transactions/${ids.midnight}`)).json() as Detail;
  const patched = await page.request.patch(`/api/v1/transactions/${ids.midnight}`, { data: { title: "台北凌晨（改）" }, headers: { "if-match": `"${before.version}"` } });
  expect(patched.status(), await patched.text()).toBe(200);
  const after = await (await page.request.get(`/api/v1/transactions/${ids.midnight}`)).json() as Detail;
  expect(after.title).toBe("台北凌晨（改）");
  expect({ channel: after.channel, createdAt: after.createdAt }).toEqual({ channel: before.channel, createdAt: before.createdAt });
  expect(after.version).toBe(before.version + 1);
});

const combos = [["sage", "light"], ["sage", "dark"], ["blue", "light"], ["blue", "dark"]] as const;
const sizes = [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 720 }] as const;

for (const combo of combos) {
  test(`截圖與標記對比：${combo.join("／")}`, async ({ browser }) => {
    const measured: unknown[] = [];
    for (const size of sizes) {
      // 截圖只拍灰綠（預設配色）；藍橙只量對比。
      if (combo[0] === "blue" && size.width !== 390) continue;
      const context = await newTestContext(browser, { storageState: state, viewport: size, isMobile: size.width <= 920, hasTouch: size.width <= 920, colorScheme: combo[1], reducedMotion: "reduce" });
      await context.addInitScript((palette) => { try { localStorage.setItem("ledger-palette", palette); } catch { /* 無儲存時維持預設 */ } }, combo[0]);
      const page = await context.newPage();
      await visit(page, `/records?month=${MONTH}`);
      await expect(page.locator("html")).toHaveAttribute("data-ledger-palette", combo[0]);
      const tag = page.locator("article.record-row .record-source").first();
      await expect(tag).toBeVisible();
      const check = await page.evaluate(() => {
        const parse = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
        const backdrop = (start: Element | null) => { for (let el = start; el; el = el.parentElement) { const bg = parse(getComputedStyle(el).backgroundColor); if (bg.length >= 3 && (bg[3] ?? 1) >= 1) return bg; } return [255, 255, 255]; };
        const lum = (c: number[]) => c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
        const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
        const tagEl = document.querySelector("article.record-row .record-source")!;
        const row = tagEl.closest("article")!;
        const amount = row.querySelector(".record-amount")!.getBoundingClientRect();
        const tagBox = tagEl.getBoundingClientRect();
        const overlap = !(tagBox.right <= amount.left || tagBox.left >= amount.right || tagBox.bottom <= amount.top || tagBox.top >= amount.bottom);
        const meta = row.querySelector(".record-meta span")!;
        return {
          tagRatio: ratio(parse(getComputedStyle(tagEl).color), backdrop(tagEl)),
          metaRatio: ratio(parse(getComputedStyle(meta).color), backdrop(meta)),
          tagSingleLine: tagBox.height < 24,
          overlap,
          overflow: document.documentElement.scrollWidth > window.innerWidth,
        };
      });
      expect(check.tagRatio).toBeGreaterThanOrEqual(4.5);
      expect(check.overlap).toBe(false);
      expect(check.overflow).toBe(false);
      expect(check.tagSingleLine).toBe(true);
      measured.push({ size: `${size.width}`, ...check });
      if (combo[0] === "sage") await page.screenshot({ path: `${outDir}/list-${size.width}-${combo[1]}.png` });
      if (combo[0] === "sage" && size.width <= 920) {
        await chooseChannel(page, "iPhone 捷徑");
        await page.locator("#record-channel").focus();
        await page.screenshot({ path: `${outDir}/filter-${size.width}-${combo[1]}.png` });
        expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
      }
      if (combo[0] === "sage" && size.width === 1440) {
        await visit(page, `/records/${ids.refunded}`);
        await page.screenshot({ path: `${outDir}/detail-${size.width}-${combo[1]}.png` });
      }
      await context.close();
    }
    results[`contrast-${combo.join("-")}`] = measured;
  });
}
