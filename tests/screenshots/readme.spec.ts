import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";
import { newTestContext, test, TEST_MONTH } from "../verification/support/test";

// 以假資料拍 README 的畫面，存到 docs/images/。日期固定為 2026-11-25，重拍時畫面才不會因日期改變。
const OUT = "docs/images";
const CATEGORIES = ["餐飲", "交通", "居家", "購物", "娛樂", "醫療"];

/** [日, 金額, 項目, 商家, 分類, 付款方式] */
type Row = [number, number, string, string | null, string, "cash" | "credit_card" | "line_pay"];
const NOVEMBER: Row[] = [
  [1, 1280, "一週食材", "生鮮超市", "餐飲", "credit_card"], [2, 65, "早餐", "巷口早餐店", "餐飲", "cash"], [3, 180, "午餐", "麵館", "餐飲", "line_pay"],
  [4, 1200, "交通月票", null, "交通", "credit_card"], [6, 520, "晚餐", "壽司店", "餐飲", "credit_card"], [7, 360, "電影票", "影城", "娛樂", "credit_card"],
  [8, 890, "一週食材", "生鮮超市", "餐飲", "credit_card"], [10, 450, "門診", "診所", "醫療", "cash"], [11, 2380, "外套", "服飾店", "購物", "credit_card"],
  [13, 150, "咖啡", "咖啡店", "餐飲", "line_pay"], [14, 640, "聚餐", "火鍋店", "餐飲", "credit_card"], [15, 1040, "一週食材", "生鮮超市", "餐飲", "credit_card"],
  [17, 399, "書", "書店", "娛樂", "credit_card"], [18, 210, "計程車", null, "交通", "line_pay"], [20, 780, "清潔用品", "生活百貨", "居家", "credit_card"],
  [21, 175, "午餐", "便當店", "餐飲", "cash"], [22, 960, "一週食材", "生鮮超市", "餐飲", "credit_card"], [24, 145, "咖啡", "咖啡店", "餐飲", "line_pay"], [25, 85, "早餐", "巷口早餐店", "餐飲", "cash"],
];

async function ok<T = unknown>(request: APIRequestContext, method: "GET" | "POST" | "PUT", path: string, data?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const response = await request.fetch(`/api/v1${path}`, { method, data, headers: method === "POST" ? { "idempotency-key": randomUUID(), ...headers } : headers });
  expect(response.ok(), `${method} ${path} ${await response.text()}`).toBe(true);
  return await response.json() as T;
}

async function seed(request: APIRequestContext) {
  const email = `screenshots-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "小安");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  let settings = await ok<Schemas["Settings"]>(request, "GET", "/settings");
  for (const name of CATEGORIES) if (!settings.categories.some((item) => item.kind === "expense" && item.name === name && !item.parentCategoryId)) await ok(request, "POST", "/categories", { name, kind: "expense" });
  settings = await ok<Schemas["Settings"]>(request, "GET", "/settings");
  const category = (name: string) => settings.categories.find((item) => item.kind === "expense" && item.name === name && !item.parentCategoryId)!.categoryId;
  const income = settings.categories.find((item) => item.kind === "income")!.categoryId;
  const paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;

  const base = { ledgerId, paymentSourceId, createdVia: "web" as const };
  // 前五個月用同一份清單，金額按月微調，趨勢圖才有起伏。
  const months = [["2026-06", 0.92], ["2026-07", 1.18], ["2026-08", 1.05], ["2026-09", 0.86], ["2026-10", 1.12], [TEST_MONTH, 1]] as const;
  await prisma.transaction.createMany({ data: months.flatMap(([month, scale]) => [
    ...NOVEMBER.map(([day, amount, title, merchant, name, paymentMethod]) => ({ ...base, kind: "expense" as const, amount: Math.round(amount * scale), title, merchant, categoryId: category(name), paymentMethod, transactionDate: new Date(`${month}-${String(day).padStart(2, "0")}`) })),
    { ...base, kind: "income" as const, paymentSourceId: null, amount: 48_000, title: "薪水", merchant: null, categoryId: income, paymentMethod: null, transactionDate: new Date(`${month}-05`) },
  ]) });

  await ok(request, "PUT", `/budgets/${TEST_MONTH}`, { totalBudget: 20_000, expectedIncome: 48_000, categoryBudgets: [
    { categoryId: category("餐飲"), amount: 8_000 }, { categoryId: category("交通"), amount: 2_000 }, { categoryId: category("購物"), amount: 3_000 }, { categoryId: category("娛樂"), amount: 1_500 },
  ] }, { "if-match": "\"0\"" });
  for (const [name, plannedAmount, dayOfMonth] of [["手機費", 599, 10], ["影音訂閱", 270, 28], ["健身房", 1_188, 30]] as const) {
    await ok(request, "POST", "/plans/fixed", { name, plannedAmount, categoryId: category(name === "健身房" ? "醫療" : "娛樂"), paymentSourceId, paymentMethod: "credit_card", dayOfMonth, startMonth: TEST_MONTH, active: true });
  }
  await ok(request, "POST", "/plans/installments", { name: "筆電分期", totalAmount: 36_000, totalPeriods: 12, categoryId: category("購物"), paymentSourceId, paymentMethod: "credit_card", dayOfMonth: 27, startMonth: TEST_MONTH });

  const trip = await ok<{ tripId: string }>(request, "POST", "/trips", { name: "東京五天", startDate: "2026-11-18", endDate: "2026-11-22", currency: "JPY", companion: { newName: "小明" } });
  await ok(request, "POST", `/trips/${trip.tripId}/exchanges`, { exchangedOn: "2026-11-16", twdAmount: 10_500, foreignAmount: "50000" });
  const expenses = [
    ["2026-11-18", "機場快線", "transport", "cash", "6400", "owner"], ["2026-11-18", "拉麵", "food", "card", "2400", "companion"],
    ["2026-11-19", "美術館門票", "tickets", "cash", "4000", "owner"], ["2026-11-20", "居酒屋", "food", "cash", "7800", "owner"], ["2026-11-21", "伴手禮", "shopping", "card", "5600", "companion"],
  ] as const;
  for (const [spentOn, title, tripCategory, method, foreignAmount, payer] of expenses) await ok(request, "POST", `/trips/${trip.tripId}/expenses`, { spentOn, title, tripCategory, method, foreignAmount, ...(method === "card" ? { twdAmount: Math.round(Number(foreignAmount) * 0.21) } : {}), payer, split: "equal" });
  return { state: await request.storageState(), tripId: trip.tripId };
}

async function shoot(page: Page, path: string, name: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("main [aria-busy='true'], main .mantine-Skeleton-root")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png`, animations: "disabled" });
}

test.afterAll(async () => { await prisma.$disconnect(); });

test("README 畫面", async ({ browser, request }) => {
  const { state, tripId } = await seed(request);
  const desktop = await newTestContext(browser, { storageState: state, viewport: { width: 1440, height: 900 }, colorScheme: "light", reducedMotion: "reduce" });
  const page = await desktop.newPage();
  await shoot(page, "/overview", "overview");
  await shoot(page, `/analysis?month=${TEST_MONTH}`, "analysis");
  await shoot(page, `/records?month=${TEST_MONTH}&view=calendar`, "calendar");
  await shoot(page, `/trips/${tripId}`, "trip");
  await desktop.close();

  const phone = await newTestContext(browser, { storageState: state, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "light", reducedMotion: "reduce" });
  const mobile = await phone.newPage();
  await shoot(mobile, "/overview", "mobile-overview");
  await mobile.getByRole("button", { name: "＋記帳", exact: true }).click();
  await expect(mobile.getByRole("dialog")).toBeVisible();
  await mobile.waitForTimeout(500);
  await mobile.screenshot({ path: `${OUT}/mobile-entry.png`, animations: "disabled" });
  await phone.close();

  const dark = await newTestContext(browser, { storageState: state, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark", reducedMotion: "reduce" });
  await shoot(await dark.newPage(), `/analysis?month=${TEST_MONTH}`, "mobile-analysis-dark");
  await dark.close();
});
