// 權威 DSL：specs/truth/features/frontend/固定與分期/dsl.md「指定日期句型」「每月多天句型」（2026-11-25）
import { expect, type Locator, type Page } from "@playwright/test";
import assert from "node:assert/strict";
import { Given, Then, When } from "../support/fixtures";
import { ScheduledPage } from "../pages";
import { selectMantineMonth } from "../support/mantine-controls";
import { settle } from "../support/wait";
import { testEndpointAt } from "../../shared/http";
import type { FrontendWorld } from "../support/world";

type PlanDetail = { planId: string; version: number; periods: Array<{ sequence: number; dueDate: string; status: string }> };

const splitList = (text: string) => text.split("、").map((item) => item.trim()).filter(Boolean);
const dayGrid = (scope: Locator | Page) => scope.getByRole("group", { name: "每月扣款日", exact: true });
const dayCell = (scope: Locator | Page, day: number | string) => dayGrid(scope).getByRole("button", { name: `${day} 日`, exact: true });
const visibleCreateForm = (page: Page) => page.getByRole("region", { name: /^新增(固定支出|分期)$/ }).first();

/** 月曆往前或往後翻到看得到該日期為止（最多兩年）。 */
async function calendarDay(scope: Locator, date: string) {
  const day = scope.locator(`[data-date="${date}"]:not([data-outside])`);
  for (let step = 0; step < 24 && !(await day.isVisible()); step++) {
    const shown = await scope.locator("[data-date]:not([data-outside])").first().getAttribute("data-date");
    const direction = shown && shown.slice(0, 7) > date.slice(0, 7) ? "上一個月" : "下一個月";
    await scope.getByRole("button", { name: direction, exact: true }).click();
  }
  await expect(day).toBeVisible();
  return day;
}

async function referenceIds(world: FrontendWorld, userName: string, categoryName: string, sourceName: string) {
  const settings = await world.api<{
    categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
    paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
  }>("GET", "/settings", {}, userName);
  assert.equal(settings.status, 200, `讀取「${userName}」帳本設定失敗（${settings.status}）`);
  let categoryId = settings.body.categories?.find((item) => item.name === categoryName && item.kind === "expense" && !item.archived)?.categoryId;
  if (!categoryId) {
    const created = await world.api<{ categoryId: string }>("POST", "/categories", { body: { name: categoryName, kind: "expense" } }, userName);
    assert.equal(created.status, 201, `建立支出分類「${categoryName}」失敗（${created.status}）`);
    categoryId = created.body.categoryId;
  }
  let paymentSourceId = settings.body.paymentSources?.find((item) => item.name === sourceName && !item.archived)?.paymentSourceId;
  if (!paymentSourceId) {
    const created = await world.api<{ paymentSourceId: string }>("POST", "/payment-sources", { body: { name: sourceName, sourceType: "credit_card" } }, userName);
    assert.equal(created.status, 201, `建立付款來源「${sourceName}」失敗（${created.status}）`);
    paymentSourceId = created.body.paymentSourceId;
  }
  return { categoryId, paymentSourceId };
}

async function arrangeFixedPlan(world: FrontendWorld, userName: string, name: string, body: Record<string, unknown>, categoryName: string, sourceName = "主要信用卡") {
  world.currentUserName = userName;
  const ids = await referenceIds(world, userName, categoryName, sourceName);
  const created = await world.api<{ planId: string }>("POST", "/plans/fixed", { body: { name, ...ids, active: true, ...body } }, userName);
  assert.equal(created.status, 201, `建立固定支出「${name}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
}

async function planByName(world: FrontendWorld, planName: string) {
  const board = await world.api<{ plans: Array<{ planId: string; name: string }> }>("GET", "/plans", {}, world.currentUserName);
  const plan = board.body.plans.find((item) => item.name === planName);
  assert.ok(plan, `找不到計畫「${planName}」`);
  const detail = await world.api<PlanDetail>("GET", `/plans/${plan.planId}`, {}, world.currentUserName);
  assert.equal(detail.status, 200, `查看計畫「${planName}」失敗（${detail.status}）`);
  return detail.body;
}

// ── Given ──────────────────────────────────────────────

Given(/^今天是 (\d{4}-\d{2}-\d{2})$/, async ({ world }: { world: FrontendWorld }, date: string) => {
  const now = `${date}T10:00:00+08:00`;
  const response = await testEndpointAt(world.baseUrl, "PUT", "clock", { body: { now } });
  assert.equal(response.status, 200, `設定測試日期「${date}」失敗（${response.status}）`);
  const page = await world.pageFor();
  await page.clock.setFixedTime(new Date(now));
});

Given(
  /^"([^"]+)" 有指定日期的固定支出 "([^"]+)"：每次 ([\d,]+)，日期 (.+)$/,
  async ({ world }: { world: FrontendWorld }, userName: string, name: string, amount: string, dates: string) => {
    await arrangeFixedPlan(world, userName, name, { plannedAmount: Number(amount.replaceAll(",", "")), dates: splitList(dates) }, "娛樂");
  },
);

Given(
  /^"([^"]+)" 有固定支出 "([^"]+)"：每月 (\d+(?:、\d+)+) 日 ([\d,]+)，從 (\d{4}) 年 (\d{1,2}) 月開始，付款來源 "([^"]+)"$/,
  async ({ world }: { world: FrontendWorld }, userName: string, name: string, days: string, amount: string, year: string, month: string, source: string) => {
    await arrangeFixedPlan(world, userName, name, {
      plannedAmount: Number(amount.replaceAll(",", "")), daysOfMonth: splitList(days).map(Number), startMonth: `${year}-${month.padStart(2, "0")}`,
    }, "日用品", source);
  },
);

Given("固定支出 {string} 的 {date} 那一次已記下本次", async ({ world }: { world: FrontendWorld }, planName: string, date: string) => {
  await world.api("GET", "/plans", { query: { month: date.slice(0, 7) } }, world.currentUserName);
  const plan = await planByName(world, planName);
  const period = plan.periods.find((item) => item.dueDate === date);
  assert.ok(period, `「${planName}」沒有 ${date} 那一次`);
  const posted = await world.api("POST", `/plans/${plan.planId}/periods/${period.sequence}/post`, {}, world.currentUserName);
  assert.equal(posted.status, 201, `記下「${planName}」${date} 那一次失敗（${posted.status}）`);
});

Given("{string} 正在新增固定支出的表單，扣款方式為 {string}", async ({ world }: { world: FrontendWorld }, userName: string, mode: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const scheduled = new ScheduledPage(page);
  await scheduled.goto();
  await settle(page);
  await scheduled.createButton("固定支出").click();
  const form = scheduled.createForm("固定支出");
  await expect(form).toBeVisible();
  await form.getByText(mode, { exact: true }).click();
});

Given("{string} 開啟 {string} 的 {string}", async ({ world }: { world: FrontendWorld }, userName: string, planName: string, action: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const scheduled = new ScheduledPage(page);
  if (new URL(page.url()).pathname !== "/scheduled") { await scheduled.goto(); await settle(page); }
  await page.getByRole("button", { name: `管理「${planName}」`, exact: true }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  await expect(page.getByRole("form", { name: `調整「${planName}」的日期`, exact: true }).locator("[data-date]").first()).toBeVisible();
});

// ── When ──────────────────────────────────────────────

When("{string} 把扣款方式切到 {string}", async ({ world }: { world: FrontendWorld }, userName: string, mode: string) => {
  const form = new ScheduledPage(await world.pageFor(userName)).createForm("固定支出");
  await form.getByText(mode, { exact: true }).click();
});

When(/^"([^"]+)" 填入每次 ([\d,]+)，並在日曆點選 (.+)$/, async ({ world }: { world: FrontendWorld }, userName: string, amount: string, dates: string) => {
  const form = new ScheduledPage(await world.pageFor(userName)).createForm("固定支出");
  await form.getByRole("textbox", { name: "每期預計金額", exact: true }).fill(amount.replaceAll(",", ""));
  for (const date of splitList(dates)) await (await calendarDay(form, date)).click();
});

When(
  /^"([^"]+)" 填入名稱 "([^"]+)"、每次 ([\d,]+)，沒有點選日期就按 "([^"]+)"$/,
  async ({ world }: { world: FrontendWorld }, userName: string, name: string, amount: string, button: string) => {
    await fillAndSaveWithoutSchedule(world, userName, name, amount, button);
  },
);

When(
  /^"([^"]+)" 填入名稱 "([^"]+)"、預計金額 ([\d,]+)，每月扣款日沒有點選就按 "([^"]+)"$/,
  async ({ world }: { world: FrontendWorld }, userName: string, name: string, amount: string, button: string) => {
    await fillAndSaveWithoutSchedule(world, userName, name, amount, button);
  },
);

async function fillAndSaveWithoutSchedule(world: FrontendWorld, userName: string, name: string, amount: string, button: string) {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const form = new ScheduledPage(page).createForm("固定支出");
  await form.getByRole("textbox", { name: "名稱", exact: true }).fill(name);
  await form.getByRole("textbox", { name: "每期預計金額", exact: true }).fill(amount.replaceAll(",", ""));
  await form.getByRole("combobox", { name: "大類", exact: true }).click();
  await page.getByRole("option").first().click();
  await form.getByLabel(/付款來源/).click();
  await page.getByRole("option").first().click();
  let posts = 0;
  const count = (request: import("@playwright/test").Request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/plans/fixed") posts++; };
  page.on("request", count);
  try {
    await form.getByRole("button", { name: button, exact: true }).click();
    await expect(form.getByText("請至少選一個扣款日期", { exact: true })).toBeVisible();
  } finally {
    page.off("request", count);
  }
  assert.equal(posts, 0, "沒選扣款日時不應送出建立請求");
}

When(
  /^"([^"]+)" 在每月扣款日點選 (\d+(?:、\d+)*) 日，從 (\d{4}) 年 (\d{1,2}) 月開始$/,
  async ({ world }: { world: FrontendWorld }, userName: string, days: string, year: string, month: string) => {
    const page = await world.pageFor(userName);
    const form = new ScheduledPage(page).createForm("固定支出");
    const startMonth = `${year}-${month.padStart(2, "0")}`;
    await selectMantineMonth(page, form.getByLabel("開始月份", { exact: true }), startMonth);
    const list = splitList(days).join(",");
    const preview = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/v1/plans/schedule-preview" && url.searchParams.get("daysOfMonth") === list && url.searchParams.get("startMonth") === startMonth;
    });
    for (const day of splitList(days)) await dayCell(form, day).click();
    await preview;
  },
);

When(/^"([^"]+)" 在每月扣款日點選 (\d+(?:、\d+)*) 日，再點一次 (\d+) 日$/, async ({ world }: { world: FrontendWorld }, userName: string, days: string, again: string) => {
  const form = visibleCreateForm(await world.pageFor(userName));
  for (const day of splitList(days)) await dayCell(form, day).click();
  await dayCell(form, again).click();
});

When(/^"([^"]+)" 在每月扣款日點選 (\d+) 日，再點 (\d+) 日$/, async ({ world }: { world: FrontendWorld }, userName: string, first: string, second: string) => {
  const form = visibleCreateForm(await world.pageFor(userName));
  await dayCell(form, first).click();
  await dayCell(form, second).click();
});

When(
  /^"([^"]+)" 在日曆點選 (\d{4}-\d{2}-\d{2})、取消 (\d{4}-\d{2}-\d{2})，按 "([^"]+)"$/,
  async ({ world }: { world: FrontendWorld }, userName: string, add: string, remove: string, button: string) => {
    const page = await world.pageFor(userName);
    const form = page.locator("form.plan-dates-form");
    await (await calendarDay(form, add)).click();
    await (await calendarDay(form, remove)).click();
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/api\/v1\/plans\/[^/]+\/dates$/.test(new URL(response.url()).pathname));
    await form.getByRole("button", { name: button, exact: true }).click();
    assert.equal((await saved).status(), 200, "調整日期應成功");
    await expect(form).toHaveCount(0);
  },
);

// ── Then ──────────────────────────────────────────────

Then("表單不顯示 {string} 與 {string}", async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  const form = new ScheduledPage(world.page).createForm("固定支出");
  for (const label of [first, second]) await expect(form.getByText(label, { exact: true })).toHaveCount(0);
});

Then("表單顯示可以一次點選多天的日曆", async ({ world }: { world: FrontendWorld }) => {
  const form = new ScheduledPage(world.page).createForm("固定支出");
  const days = form.locator("[data-date]:not([data-outside])");
  await expect(days.first()).toBeVisible();
  await days.nth(3).click();
  await days.nth(10).click();
  await expect(days.nth(3)).toHaveAttribute("data-selected", "true");
  await expect(days.nth(10)).toHaveAttribute("data-selected", "true");
});

Then("日曆下方顯示錯誤 {string}", async ({ world }: { world: FrontendWorld }, message: string) => {
  const form = new ScheduledPage(world.page).createForm("固定支出");
  await expect(form.locator(".plan-schedule-field").getByText(message, { exact: true })).toBeVisible();
});

Then("每月扣款日下方顯示錯誤 {string}", async ({ world }: { world: FrontendWorld }, message: string) => {
  const form = new ScheduledPage(world.page).createForm("固定支出");
  await expect(form.locator(".day-grid-field").getByText(message, { exact: true })).toBeVisible();
});

Then("帳上共有 {int} 個計畫", async ({ world }: { world: FrontendWorld }, count: number) => {
  const board = await world.api<{ plans: unknown[] }>("GET", "/plans", {}, world.currentUserName);
  assert.equal(board.body.plans.length, count, "計畫數量不符");
});

Then(/^每月扣款日的格子上 (\d+(?:、\d+)*) 為已選$/, async ({ world }: { world: FrontendWorld }, days: string) => {
  const form = visibleCreateForm(world.page);
  await expect(dayGrid(form).locator('button[aria-pressed="true"]')).toHaveText(splitList(days));
});

Then("每月扣款日的格子上只有 {int} 為已選", async ({ world }: { world: FrontendWorld }, day: number) => {
  const form = visibleCreateForm(world.page);
  await expect(dayGrid(form).locator('button[aria-pressed="true"]')).toHaveText([String(day)]);
});

Then("計畫 {string} 顯示 {string}", async ({ world }: { world: FrontendWorld }, planName: string, text: string) => {
  await expect(new ScheduledPage(world.page).planCard(planName)).toContainText(text);
});

Then("計畫 {string} 有 {string} 按鈕", async ({ world }: { world: FrontendWorld }, planName: string, button: string) => {
  await expect(new ScheduledPage(world.page).planCard(planName).getByRole("button", { name: button, exact: true })).toBeVisible();
});

Then(/^日曆上 (\d{4}-\d{2}-\d{2}) 與 (\d{4}-\d{2}-\d{2}) 為已選$/, async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  const form = world.page.locator("form.plan-dates-form");
  for (const date of [first, second]) {
    const day = await calendarDay(form, date);
    const selected = await day.getAttribute("data-selected");
    const processed = await day.getAttribute("data-processed");
    assert.ok(selected === "true" || processed !== null, `日曆上 ${date} 應為已選`);
  }
});

Then(/^日曆上 (\d{4}-\d{2}-\d{2}) 無法取消選取$/, async ({ world }: { world: FrontendWorld }, date: string) => {
  const form = world.page.locator("form.plan-dates-form");
  const day = await calendarDay(form, date);
  await expect(day).toBeDisabled();
  await expect(day).toHaveAttribute("data-processed");
  await day.click({ force: true });
  await expect(day).toHaveAttribute("data-processed");
});

Then("{string} 的各次依序為 {string}", async ({ world }: { world: FrontendWorld }, planName: string, dates: string) => {
  const plan = await planByName(world, planName);
  assert.deepEqual(plan.periods.map((period) => period.dueDate), splitList(dates), `「${planName}」的各次不符`);
});

Then("待處理有兩列 {string}，分別顯示 {string} 與 {string}", async ({ world }: { world: FrontendWorld }, planName: string, first: string, second: string) => {
  const rows = world.page.getByRole("region", { name: "待處理", exact: true }).locator(".action-row").filter({ hasText: planName });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(first);
  await expect(rows.nth(1)).toContainText(second);
});
