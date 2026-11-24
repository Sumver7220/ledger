import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../src/server/db/prisma";
import { createCredentialUser } from "../../src/server/auth/provision";
import type { Schemas } from "../../src/contracts";

// F01 後續：退款、分攤修改、往來、固定／分期、預算的金額與整數欄位。
// 非法值不可因失焦、送出被改成另一個數字（修正前 0→1、-5→5、1.5→1、扣款日 35→31），也不可寫入；合法值依原樣儲存。
let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
let ledgerId: string;
let categoryId: string;
let paymentSourceId: string;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
const month = today.slice(0, 7);

type Case = { raw: string; message: string };
const positive: Case[] = [
  { raw: "", message: "請輸入金額" },
  { raw: "0", message: "金額需為大於 0 的整數元" },
  { raw: "1.5", message: "金額需為大於 0 的整數元" },
  { raw: "-5", message: "金額不可為負數" },
  { raw: "2000000001", message: "金額不可超過 NT$ 2,000,000,000" },
];
const nonNegative: Case[] = [
  { raw: "", message: "請輸入金額" },
  { raw: "-5", message: "金額不可為負數" },
  { raw: "1.5", message: "金額需為 0 以上的整數元" },
];
const submitModes = ["click", "enter", "blur"] as const;
type SubmitMode = typeof submitModes[number];

const visit = async (page: Page, path: string) => { await page.goto(path); await page.waitForLoadState("networkidle"); };
const mutations = (page: Page, pattern: RegExp) => {
  const seen: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET" && pattern.test(new URL(request.url()).pathname)) seen.push(`${request.method()} ${request.postData() ?? ""}`); });
  return seen;
};
async function submit(field: Locator, save: Locator, mode: SubmitMode) {
  if (mode === "enter") { await field.focus(); await field.press("Enter"); return; }
  if (mode === "blur") { await field.focus(); await field.press("Tab"); }
  await save.click();
}
async function expectKept(field: Locator, raw: string, message: string, label: string) {
  await expect(field, label).toHaveValue(raw);
  await expect(field, label).toHaveAttribute("aria-invalid", "true");
  await expect(field, label).toHaveAccessibleDescription(message);
}
/** 每個非法值 × 三種送出方式：欄位值不變、錯誤與欄位關聯、沒有寫入請求。 */
async function expectRejected(field: Locator, save: Locator, cases: Case[], seen: string[], name: string) {
  for (const { raw, message } of cases) {
    for (const mode of submitModes) {
      await field.fill(raw);
      await submit(field, save, mode);
      await expectKept(field, raw, message, `${name} ${JSON.stringify(raw)} via ${mode}`);
    }
  }
  expect(seen, name).toEqual([]);
}
const post = (page: Page, path: string, data: unknown) => page.request.post(path, { headers: { "idempotency-key": randomUUID() }, data });

test.beforeAll(async ({ request }) => {
  const email = `adjacent-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "相鄰金額驗證");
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

test("expense refund starts empty, rejects invalid amounts and stores legal ones exactly", async ({ page }) => {
  const expense = await prisma.transaction.create({ data: { ledgerId, kind: "expense", title: "退款驗證", amount: 500, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date(today) } });
  const seen = mutations(page, /\/refunds/);
  await visit(page, `/records/${expense.id}`);
  await page.getByRole("button", { name: "退款退款驗證" }).click();
  const form = page.getByRole("form", { name: "記退款" });
  const amount = form.getByRole("textbox", { name: "退款金額" });
  await expect(amount).toHaveValue("");
  await expectRejected(amount, form.getByRole("button", { name: "記退款" }), positive, seen, "refund");
  await amount.fill("1");
  await amount.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "已記錄退款" })).toBeVisible();
  const refund = await prisma.refund.findFirstOrThrow({ where: { transactionId: expense.id } });
  expect([refund.amount, refund.selfAmount]).toEqual([1, 1]);

  seen.length = 0;
  await page.getByRole("button", { name: /^修改 .* 的退款$/ }).click();
  const editForm = page.getByRole("form", { name: "修改退款" });
  const editAmount = editForm.getByRole("textbox", { name: "退款金額" });
  await expect(editAmount).toHaveValue("1");
  await expectRejected(editAmount, editForm.getByRole("button", { name: "儲存修改" }), [{ raw: "0", message: "金額需為大於 0 的整數元" }], seen, "refund edit");
  await editAmount.fill("2");
  await submit(editAmount, editForm.getByRole("button", { name: "儲存修改" }), "blur");
  await expect(page.getByRole("status").filter({ hasText: "退款已更新" })).toBeVisible();
  expect((await prisma.refund.findUniqueOrThrow({ where: { id: refund.id } })).amount).toBe(2);
});

test("split shares and split refunds keep 0 legal only where the rule allows it", async ({ page }) => {
  expect((await post(page, "/api/v1/split-payments", { title: "分攤驗證", paymentTotal: 300, selfShare: 100, shares: [{ counterparty: { newName: "小明" }, amount: 200 }], transactionDate: today, categoryId, paymentMethod: "cash", paymentSourceId })).ok()).toBe(true);
  const split = await prisma.transaction.findFirstOrThrow({ where: { ledgerId, title: "分攤驗證" } });
  const puts = mutations(page, /^\/api\/v1\/split-payments\//);
  await visit(page, `/records/${split.id}`);
  await page.getByRole("button", { name: "修改分攤" }).click();
  const section = page.getByRole("region", { name: "分攤明細" });
  const self = section.getByRole("textbox", { name: "自己分攤" });
  const share = section.getByRole("textbox", { name: "小明 分攤" });
  const save = section.getByRole("button", { name: "儲存" });
  await expectRejected(share, save, positive, puts, "split share");
  await share.fill("200");
  await expectRejected(self, save, nonNegative, puts, "split self");

  // 非法值留在畫面時重新整理，分頁草稿仍顯示原文。
  await self.fill("100");
  await share.fill("0");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("textbox", { name: "小明 分攤" })).toHaveValue("0");

  await page.getByRole("textbox", { name: "自己分攤" }).fill("0");
  await page.getByRole("textbox", { name: "小明 分攤" }).fill("300");
  await page.getByRole("region", { name: "分攤明細" }).getByRole("button", { name: "儲存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "已儲存" })).toBeVisible();
  expect((await prisma.transaction.findUniqueOrThrow({ where: { id: split.id } })).amount).toBe(0);
  expect((await prisma.debt.findFirstOrThrow({ where: { ledgerId, originalAmount: 300 } })).originalAmount).toBe(300);

  const refunds = mutations(page, /\/refunds/);
  await page.getByRole("button", { name: "退款分攤驗證" }).click();
  const form = page.getByRole("form", { name: "記退款" });
  const refundSave = form.getByRole("button", { name: "儲存", exact: true });
  await form.getByRole("textbox", { name: "退款金額" }).fill("50");
  await expectRejected(form.getByRole("textbox", { name: "自己分得" }), refundSave, nonNegative, refunds, "split refund self");
  await form.getByRole("textbox", { name: "自己分得" }).fill("0");
  await expectRejected(form.getByRole("textbox", { name: "小明 分得" }), refundSave, nonNegative, refunds, "split refund share");
  await form.getByRole("textbox", { name: "小明 分得" }).fill("50");
  await refundSave.click();
  await expect(page.getByRole("status").filter({ hasText: "已記錄退款" })).toBeVisible();
  const refund = await prisma.refund.findFirstOrThrow({ where: { transactionId: split.id }, include: { allocations: true } });
  expect([refund.amount, refund.selfAmount, refund.allocations.map((item) => item.amount)]).toEqual([50, 0, [50]]);
});

test("debt settlement, settlement edit and debt edit reject invalid amounts and store legal ones", async ({ page }) => {
  expect((await post(page, "/api/v1/debts", { counterparty: { newName: "阿華" }, direction: "lent", originalAmount: 1000, occurredOn: today })).ok()).toBe(true);
  const debt = await prisma.debt.findFirstOrThrow({ where: { ledgerId, originalAmount: 1000 } });
  const settlements = mutations(page, /\/settlements/);
  await visit(page, `/balances/${debt.id}`);
  await page.getByRole("button", { name: "收回款項" }).click();
  const settleForm = page.getByRole("region", { name: "結清" });
  const amount = settleForm.getByRole("textbox", { name: "收回金額" });
  await expectRejected(amount, settleForm.getByRole("button", { name: "儲存" }), positive, settlements, "settlement");
  await amount.fill("1");
  await settleForm.getByRole("button", { name: "儲存" }).click();
  await expect.poll(() => prisma.settlement.count({ where: { debtId: debt.id } })).toBe(1);
  const settlement = await prisma.settlement.findFirstOrThrow({ where: { debtId: debt.id } });
  expect(settlement.amount).toBe(1);
  settlements.length = 0;

  await page.getByRole("button", { name: /^修改 .*收回$/ }).click();
  const editAmount = page.locator(".settlement-edit-form").getByRole("textbox", { name: "收回金額" });
  await expect(editAmount).toHaveValue("1");
  await expectRejected(editAmount, page.locator(".settlement-edit-form").getByRole("button", { name: "儲存" }), [{ raw: "0", message: "金額需為大於 0 的整數元" }], settlements, "settlement edit");
  await editAmount.fill("3");
  await editAmount.press("Enter");
  await expect.poll(async () => (await prisma.settlement.findUniqueOrThrow({ where: { id: settlement.id } })).amount).toBe(3);

  const debtPatches = mutations(page, /^\/api\/v1\/debts\/[^/]+$/);
  await page.getByRole("button", { name: "修改", exact: true }).click();
  const debtForm = page.getByRole("form", { name: "修改往來款" });
  const original = debtForm.getByRole("textbox", { name: "原始金額" });
  await expectRejected(original, debtForm.getByRole("button", { name: "儲存" }), positive, debtPatches, "debt original");
  await original.fill("1500");
  await submit(original, debtForm.getByRole("button", { name: "儲存" }), "blur");
  await expect.poll(async () => (await prisma.debt.findUniqueOrThrow({ where: { id: debt.id } })).originalAmount).toBe(1500);
});

test("posting a period and adjusting a plan amount keep invalid input and store legal amounts", async ({ page }) => {
  expect((await post(page, "/api/v1/plans/fixed", { name: "固定驗證", plannedAmount: 300, categoryId, paymentSourceId, dayOfMonth: 1, startMonth: month, active: true })).ok()).toBe(true);
  const plan = await prisma.plan.findFirstOrThrow({ where: { ledgerId, name: "固定驗證" } });
  const posts = mutations(page, /\/periods\/\d+\/post$/);
  await visit(page, "/scheduled");
  const row = page.locator(".plan-period-row").filter({ hasText: "固定驗證" });
  await row.getByRole("button", { name: "記下本次" }).click();
  const actual = row.getByRole("textbox", { name: "實付金額（元）" });
  await expectRejected(actual, row.getByRole("button", { name: "確認入帳" }), positive, posts, "period post");
  await actual.fill("1");
  await row.getByRole("button", { name: "確認入帳" }).click();
  await expect(page.getByText("已記下「固定驗證」NT$ 1")).toBeVisible();
  const period = await prisma.planPeriod.findFirstOrThrow({ where: { planId: plan.id, sequence: 1 }, include: { transaction: true } });
  expect(period.transaction?.amount).toBe(1);

  const adjustments = mutations(page, /\/amount$/);
  await page.getByRole("button", { name: "管理「固定驗證」" }).click();
  await page.getByRole("menuitem", { name: "調整金額" }).click();
  const form = page.getByRole("form", { name: "調整「固定驗證」的金額" });
  const newAmount = form.getByRole("textbox", { name: "新的金額" });
  await expectRejected(newAmount, form.getByRole("button", { name: "儲存" }), positive, adjustments, "plan amount");
  await newAmount.fill("450");
  await newAmount.press("Enter");
  await expect(page.getByText("已調整「固定驗證」的金額。")).toBeVisible();
  const next = await prisma.planPeriod.findFirstOrThrow({ where: { planId: plan.id, sequence: 2 } });
  expect(next.plannedAmount).toBe(450);
});

test("creating fixed and installment plans shows range errors instead of clamping", async ({ page }) => {
  const creates = mutations(page, /^\/api\/v1\/plans\/(fixed|installments)$/);
  await visit(page, "/scheduled");
  await page.getByRole("button", { name: "新增固定支出" }).click();
  let form = page.getByRole("region", { name: "新增固定支出" });
  await form.getByRole("textbox", { name: "名稱" }).fill("新固定驗證");
  const planned = form.getByRole("textbox", { name: "每期預計金額" });
  const day = form.getByRole("textbox", { name: "扣款日" });
  const save = form.getByRole("button", { name: "儲存" });
  // 兩欄都錯：按 Enter 送出時都標示錯誤，並聚焦第一個。
  // （點儲存時，失焦錯誤會先把按鈕往下推，該次點擊不會送出；兩種方式都不寫入，錯誤也都顯示。）
  await planned.fill("0");
  await day.fill("35");
  await day.press("Enter");
  await expectKept(planned, "0", "金額需為大於 0 的整數元", "planned 0");
  await expectKept(day, "35", "扣款日需為 1 到 31 的整數", "day 35");
  await expect(planned).toBeFocused();
  await expect(form.getByText("扣款日要在 1 到 31 之間。")).toBeVisible();
  await planned.fill("321");
  await expectRejected(day, save, [{ raw: "", message: "請輸入扣款日" }, { raw: "0", message: "扣款日需為 1 到 31 的整數" }, { raw: "1.5", message: "扣款日需為 1 到 31 的整數" }, { raw: "32", message: "扣款日需為 1 到 31 的整數" }], creates, "fixed day");
  await day.fill("31");
  await form.getByRole("combobox", { name: "大類", exact: true }).click();
  await page.getByRole("option").first().click();
  await form.getByRole("combobox", { name: "付款來源", exact: true }).click();
  await page.getByRole("option").first().click();
  await save.click();
  await expect.poll(() => prisma.plan.count({ where: { ledgerId, name: "新固定驗證" } })).toBe(1);
  const fixed = await prisma.plan.findFirstOrThrow({ where: { ledgerId, name: "新固定驗證" } });
  expect([fixed.plannedAmount, fixed.daysOfMonth]).toEqual([321, [31]]);

  creates.length = 0;
  await page.getByRole("button", { name: "新增分期" }).click();
  form = page.getByRole("region", { name: "新增分期" });
  await form.getByRole("textbox", { name: "名稱" }).fill("分期驗證");
  const total = form.getByRole("textbox", { name: "分期總額" });
  const periods = form.getByRole("textbox", { name: "總期數" });
  const processed = form.getByRole("textbox", { name: "已付期數" });
  const installmentSave = form.getByRole("button", { name: "儲存" });
  await total.fill("0");
  await periods.fill("400");
  await processed.fill("500");
  await processed.press("Enter");
  await expectKept(total, "0", "金額需為大於 0 的整數元", "total 0");
  await expectKept(periods, "400", "總期數需為 1 到 360 的整數", "periods 400");
  await expectKept(processed, "500", "已付期數需為 0 到 360 的整數", "processed 500");
  await expect(total).toBeFocused();
  await total.fill("1200");
  await processed.fill("0");
  await expectRejected(periods, installmentSave, [{ raw: "", message: "請輸入總期數" }, { raw: "0", message: "總期數需為 1 到 360 的整數" }, { raw: "361", message: "總期數需為 1 到 360 的整數" }], creates, "installment periods");
  await periods.fill("12");
  await expectRejected(processed, installmentSave, [{ raw: "-1", message: "已付期數需為 0 到 360 的整數" }, { raw: "1.5", message: "已付期數需為 0 到 360 的整數" }], creates, "installment processed");
  await processed.fill("0");
  await form.getByRole("combobox", { name: "大類", exact: true }).click();
  await page.getByRole("option").first().click();
  await form.getByRole("combobox", { name: "付款來源", exact: true }).click();
  await page.getByRole("option").first().click();
  await installmentSave.click();
  await expect.poll(() => prisma.plan.count({ where: { ledgerId, name: "分期驗證" } })).toBe(1);
  const installment = await prisma.plan.findFirstOrThrow({ where: { ledgerId, name: "分期驗證" } });
  expect([installment.totalAmount, installment.totalPeriods]).toEqual([1200, 12]);
});

test("budget keeps 0 and blank legal but no longer turns -5 into 5 or 1.5 into 1", async ({ page }) => {
  const puts = mutations(page, /^\/api\/v1\/budgets\//);
  await visit(page, `/budgets/${month}`);
  await page.getByRole("button", { name: "空白開始" }).click();
  const total = page.getByRole("textbox", { name: "總支出預算" });
  const income = page.getByRole("textbox", { name: "預計收入" });
  const save = page.getByRole("button", { name: "儲存預算" });
  await expectRejected(total, save, [{ raw: "-5", message: "金額不可為負數" }, { raw: "1.5", message: "金額需為 0 以上的整數元" }, { raw: "2000000001", message: "金額不可超過 NT$ 2,000,000,000" }], puts, "budget total");
  await total.fill("0");
  await expectRejected(income, save, [{ raw: "-5", message: "金額不可為負數" }, { raw: "1.5", message: "金額需為 0 以上的整數元" }], puts, "budget income");
  await income.fill("");
  await page.getByRole("textbox", { name: "餐飲" }).fill("3000");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "已儲存" })).toBeVisible();
  const budget = await prisma.monthlyBudget.findFirstOrThrow({ where: { ledgerId }, include: { categoryBudgets: true } });
  expect([budget.totalBudget, budget.expectedIncome, budget.categoryBudgets.map((item) => item.amount)]).toEqual([0, null, [3000]]);
});

test("adjacent APIs still reject invalid numbers without changing data", async ({ page }) => {
  const expense = await prisma.transaction.create({ data: { ledgerId, kind: "expense", title: "後端相鄰驗證", amount: 400, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date(today) } });
  expect((await post(page, "/api/v1/debts", { counterparty: { newName: "後端對象" }, direction: "lent", originalAmount: 700, occurredOn: today })).ok()).toBe(true);
  const debt = await prisma.debt.findFirstOrThrow({ where: { ledgerId, originalAmount: 700 } });
  const before = { refunds: await prisma.refund.count({ where: { ledgerId } }), settlements: await prisma.settlement.count({ where: { ledgerId } }), plans: await prisma.plan.count({ where: { ledgerId } }) };
  const responses = [
    await post(page, `/api/v1/transactions/${expense.id}/refunds`, { refundDate: today, amount: 0 }),
    await post(page, `/api/v1/debts/${debt.id}/settlements`, { amount: 0, settledOn: today }),
    await post(page, "/api/v1/plans/fixed", { name: "後端扣款日", plannedAmount: 100, categoryId, paymentSourceId, dayOfMonth: 35, startMonth: month, active: true }),
    await post(page, "/api/v1/plans/installments", { name: "後端期數", totalAmount: 100, totalPeriods: 361, categoryId, paymentSourceId, dayOfMonth: 1, startMonth: month }),
    await page.request.put(`/api/v1/budgets/${month}`, { headers: { "if-match": "\"0\"" }, data: { totalBudget: -5, categoryBudgets: [], expectedIncome: null } }),
  ];
  for (const response of responses) expect(response.status(), response.url()).toBeGreaterThanOrEqual(400);
  for (const response of responses) expect(response.status(), response.url()).toBeLessThan(500);
  expect({ refunds: await prisma.refund.count({ where: { ledgerId } }), settlements: await prisma.settlement.count({ where: { ledgerId } }), plans: await prisma.plan.count({ where: { ledgerId } }) }).toEqual(before);
  expect(await prisma.monthlyBudget.findFirst({ where: { ledgerId, totalBudget: { lt: 0 } } })).toBeNull();
});

test("adjacent error states stay readable across viewports, palettes and brightness", async ({ page }, testInfo) => {
  const expense = await prisma.transaction.create({ data: { ledgerId, kind: "expense", title: "畫面退款", amount: 800, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date(today) } });
  for (const [width, height, palette, scheme] of [[1440, 1000, "sage", "light"], [390, 844, "blue", "dark"], [820, 1180, "blue", "light"], [390, 844, "sage", "dark"]] as const) {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: scheme });
    await page.addInitScript((value) => { try { localStorage.setItem("ledger-palette", value); } catch { /* 無法保存時用預設。 */ } }, palette);

    await visit(page, `/records/${expense.id}`);
    await page.getByRole("button", { name: "退款畫面退款" }).click();
    const refund = page.getByRole("form", { name: "記退款" }).getByRole("textbox", { name: "退款金額" });
    await refund.fill("0");
    await page.getByRole("form", { name: "記退款" }).getByRole("button", { name: "記退款" }).click();
    await expect(refund).toHaveAccessibleDescription("金額需為大於 0 的整數元");
    await expect(page.locator(".mantine-InputWrapper-error").filter({ hasText: "金額需為大於 0 的整數元" })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`refund-error-${width}-${palette}-${scheme}.png`) });

    await visit(page, "/scheduled");
    await page.getByRole("button", { name: "新增固定支出" }).click();
    const form = page.getByRole("region", { name: "新增固定支出" });
    await form.getByRole("textbox", { name: "名稱" }).fill("畫面檢查");
    await form.getByRole("textbox", { name: "每期預計金額" }).fill("0");
    await form.getByRole("textbox", { name: "扣款日" }).fill("35");
    await form.getByRole("button", { name: "儲存" }).click();
    await expect(form.getByRole("textbox", { name: "扣款日" })).toHaveAccessibleDescription("扣款日需為 1 到 31 的整數");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await form.getByRole("textbox", { name: "扣款日" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`plan-error-${width}-${palette}-${scheme}.png`) });
  }
});
