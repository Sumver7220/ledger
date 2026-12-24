// N01 階段 4 收尾 S4-C1（specs/changes/2026-11-15-monthly-spending.md）：分析頁單月資料的請求先後。
// 只有最新一次請求能更新畫面：同月份由 ledger:updated 觸發的較早請求晚到時，不論成功或失敗都不能蓋掉較新的結果；
// 另保留既有保護：不同月份慢回應、不帶月份的初次載入失敗後重試、切趨勢再回單月。
// 回應一律由真實伺服器取得（route.fetch），只控制送達順序；失敗回應以 500 模擬。伺服器時鐘為測試預設 2026-11-25。
import { expect, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";
import { test } from "./support/test";

type Spending = Schemas["MonthlySpending"];
type Account = { state: Awaited<ReturnType<APIRequestContext["storageState"]>>; ledgerId: string; categoryId: string; sourceId: string };

let user: Account;

test.beforeAll(async ({ request }) => {
  const email = `n01-race-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "花費去向請求先後");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: owner.id } })).id;
  const categoryId = (await prisma.category.create({ data: { ledgerId, kind: "expense", name: "請求先後" } })).id;
  const sourceId = settings.defaults.paymentSource!.paymentSourceId;
  await prisma.transaction.createMany({ data: ["2026-09-08", "2026-10-08", "2026-11-08"].map((date, index) => ({
    ledgerId, kind: "expense" as const, amount: 1_000 * (index + 1), title: `基準 ${date}`, merchant: null, categoryId, paymentSourceId: sourceId,
    paymentMethod: "cash" as const, createdVia: "web" as const, transactionDate: new Date(`${date}T00:00:00Z`),
  })) });
  user = { state: await request.storageState(), ledgerId, categoryId, sourceId };
});
test.beforeEach(async ({ context }) => { await context.addCookies(user.state.cookies); });
test.afterAll(async () => { await prisma.$disconnect(); });

const summary = (page: Page) => page.getByRole("region", { name: "單月摘要", exact: true }).locator(".analysis-hero-value");
const loadError = (page: Page) => page.getByRole("alert").filter({ hasText: "目前無法載入分析資料" });
const shown = (amount: number) => `$${amount.toLocaleString("zh-TW")}`;

async function addExpense(amount: number, date = "2026-11-10") {
  await prisma.transaction.create({ data: {
    ledgerId: user.ledgerId, kind: "expense", amount, title: `新增 ${amount}`, merchant: null, categoryId: user.categoryId, paymentSourceId: user.sourceId,
    paymentMethod: "cash", createdVia: "web", transactionDate: new Date(`${date}T00:00:00Z`),
  } });
}
async function monthTotal(page: Page, month: string) {
  return ((await (await page.request.get(`/api/v1/analysis/month?month=${month}`)).json()) as Spending).totals.expense;
}

/** 依呼叫順序決定每次 /analysis/month 的處理：hold 先向伺服器取回真實回應再等待放行；fail 回 500；其餘直接通過。 */
type Plan = "pass" | "hold" | "fail" | "hold-fail";
type Slot = { captured: Promise<void>; release: () => void; mark: () => void; gate: Promise<void> };
function slot(): Slot {
  let release!: () => void; let mark!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const captured = new Promise<void>((resolve) => { mark = resolve; });
  return { captured, release, mark, gate };
}
const failure = { status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL", message: "boom" } }) };
async function control(page: Page, plans: Plan[]) {
  const held = plans.map(slot);
  const urls: string[] = [];
  await page.route("**/api/v1/analysis/month*", async (route: Route) => {
    const index = urls.push(route.request().url()) - 1;
    const plan = plans[index] ?? "pass";
    if (plan === "fail") { await route.fulfill(failure); return; }
    if (plan === "pass") { await route.continue(); return; }
    const response = await route.fetch();
    held[index]!.mark();
    await held[index]!.gate;
    if (plan === "hold-fail") await route.fulfill(failure);
    else await route.fulfill({ response });
  });
  return { held, urls };
}

async function openMonth(page: Page, query: string) {
  await page.goto(`/analysis?${query}`);
  await expect(summary(page)).toBeVisible();
}
const notify = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("ledger:updated")));
/** 較早請求放行後，等它確實送達並給 React 提交的時間，再斷言畫面沒有退回。 */
async function releaseAndSettle(page: Page, release: () => void, urls: string[], count: number) {
  const done = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/v1/analysis/month").catch(() => null);
  release();
  await done;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 300))));
  expect(urls).toHaveLength(count);
}

test("同月份：較早的成功回應晚到，不得蓋掉較新的金額", async ({ page }) => {
  await openMonth(page, "month=2026-11");
  const before = await monthTotal(page, "2026-11");
  const { held, urls } = await control(page, ["hold", "pass"]);
  await notify(page);
  await held[0]!.captured;
  await addExpense(777);
  await notify(page);
  await expect(summary(page)).toHaveText(shown(before + 777));
  await releaseAndSettle(page, held[0]!.release, urls, 2);
  await expect(summary(page)).toHaveText(shown(before + 777));
  await expect(loadError(page)).toHaveCount(0);
});

test("同月份：較早的請求晚到時失敗，不得以錯誤蓋掉較新的金額", async ({ page }) => {
  await openMonth(page, "month=2026-11");
  const before = await monthTotal(page, "2026-11");
  const { held, urls } = await control(page, ["hold-fail", "pass"]);
  await notify(page);
  await held[0]!.captured;
  await addExpense(333);
  await notify(page);
  await expect(summary(page)).toHaveText(shown(before + 333));
  await releaseAndSettle(page, held[0]!.release, urls, 2);
  await expect(loadError(page)).toHaveCount(0);
  await expect(summary(page)).toHaveText(shown(before + 333));
});

test("同月份：較新的請求失敗後，較早的成功晚到不得蓋掉失敗提示；重新載入取得最新金額", async ({ page }) => {
  await openMonth(page, "month=2026-11");
  const { held, urls } = await control(page, ["hold", "fail", "pass"]);
  await notify(page);
  await held[0]!.captured;
  await addExpense(222);
  const after = await monthTotal(page, "2026-11");
  await notify(page);
  await expect(loadError(page)).toBeVisible();
  await releaseAndSettle(page, held[0]!.release, urls, 2);
  await expect(loadError(page)).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  await loadError(page).getByRole("button", { name: "重新載入" }).click();
  await expect(summary(page)).toHaveText(shown(after));
  expect(urls).toHaveLength(3);
});

test("不同月份：切到 10 月的慢回應晚於 9 月送達，畫面仍是 9 月", async ({ page }) => {
  await openMonth(page, "month=2026-11");
  const september = await monthTotal(page, "2026-09");
  const { held, urls } = await control(page, ["hold", "pass"]);
  const switcher = page.getByRole("group", { name: "切換月份" });
  await switcher.getByRole("button", { name: "上一個月" }).click();
  await held[0]!.captured;
  await switcher.getByRole("button", { name: "上一個月" }).click();
  await expect(page).toHaveURL(/month=2026-09/);
  await expect(summary(page)).toHaveText(shown(september));
  await releaseAndSettle(page, held[0]!.release, urls, 2);
  await expect(page).toHaveURL(/month=2026-09/);
  await expect(summary(page)).toHaveText(shown(september));
  expect(urls[0]).toContain("month=2026-10");
});

test("不帶月份的初次載入失敗後重試：網址與請求都是伺服器本月，不重抓", async ({ page }) => {
  const { urls } = await control(page, ["fail", "pass"]);
  await page.goto("/analysis");
  await expect(loadError(page)).toBeVisible();
  await loadError(page).getByRole("button", { name: "重新載入" }).click();
  await expect(summary(page)).toHaveText(shown(await monthTotal(page, "2026-11")));
  await expect(page).toHaveURL(/\/analysis\?month=2026-11$/);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
  expect(urls).toHaveLength(2);
  expect(urls.map((url) => new URL(url).searchParams.get("month"))).toEqual(["2026-11", "2026-11"]);
});

test("切趨勢再回單月：切換前送出的同月請求晚到，不得蓋掉回單月後的金額", async ({ page }) => {
  await openMonth(page, "month=2026-11");
  const before = await monthTotal(page, "2026-11");
  const { held, urls } = await control(page, ["hold"]);
  await notify(page);
  await held[0]!.captured;
  await addExpense(111);
  const mode = page.getByRole("radiogroup", { name: "分析模式" });
  await mode.getByText("趨勢", { exact: true }).click();
  await expect(page).toHaveURL(/view=trend|fromMonth=/);
  await mode.getByText("單月", { exact: true }).click();
  await expect(summary(page)).toHaveText(shown(before + 111));
  await releaseAndSettle(page, held[0]!.release, urls, urls.length);
  await expect(summary(page)).toHaveText(shown(before + 111));
});

test("分頁開著跨到下個月：從趨勢切回單月時改用伺服器的新本月", async ({ page }) => {
  await page.goto("/analysis?view=trend");
  await page.waitForLoadState("networkidle");
  try {
    expect((await page.request.put("/api/test/clock", { data: { now: "2026-12-02T10:00:00+08:00" } })).ok()).toBe(true);
    await page.getByRole("radiogroup", { name: "分析模式" }).getByText("單月", { exact: true }).click();
    await expect(page).toHaveURL(/\/analysis\?month=2026-12$/);
    await expect(page.getByRole("button", { name: "分析月份" })).toContainText("12 月");
  } finally {
    await page.request.delete("/api/test/clock");
  }
});
