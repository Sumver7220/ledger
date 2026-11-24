// 權威 DSL：specs/truth/features/backend/固定與分期/dsl.md「指定日期句型」「每月多天句型」（2026-11-25）
import assert from "node:assert/strict";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { query } from "../../shared/db";
import { ensureCategory, ensurePaymentSource } from "../../shared/reference-data";
import type { LedgerWorld } from "../support/world";
import { takeSnapshot } from "../support/snapshot";
import { parseAmount, parseMonth } from "../../shared/parse";

type ApiPeriod = { sequence: number; periodMonth: string; dueDate: string; plannedAmount: number; status: string; transactionAmount?: number | null };
type PlanBody = { planId: string; version: number; schedule?: string; daysOfMonth?: number[] | null; plannedAmount?: number | null; periods?: ApiPeriod[] };

const statusByText: Record<string, string> = { 待處理: "pending", 已入帳: "posted", 略過: "skipped" };
const splitList = (text: string) => text.split("、").map((item) => item.trim()).filter(Boolean);
const dayList = (text: string) => splitList(text).map(Number);

async function createFixedPlan(world: LedgerWorld, userName: string | undefined, name: string, body: Record<string, unknown>, categoryName = "娛樂", sourceName = "主要信用卡") {
  const user = await world.user(userName);
  const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
  const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
  world.beforeSnapshot = await takeSnapshot(user.ledgerId);
  world.lastResponse = await apiRequest("POST", "/plans/fixed", { cookie: user.cookie, body: { name, categoryId, paymentSourceId, active: true, ...body } });
  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(after.transactions, world.beforeSnapshot.transactions, "建立固定支出不得新增收支交易");
  if (world.lastResponse.status === 201) {
    const created = world.lastResponse.body as PlanBody;
    world.plans[name] = { id: created.planId, kind: "fixed", version: created.version };
  }
  return world.lastResponse;
}

async function arrangeFixedPlan(world: LedgerWorld, userName: string, name: string, body: Record<string, unknown>, categoryName?: string, sourceName?: string) {
  const response = await createFixedPlan(world, userName, name, body, categoryName, sourceName);
  assert.equal(response.status, 201, `建立固定支出「${name}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
}

async function planDetail(world: LedgerWorld, planName: string) {
  const user = await world.user();
  const plan = world.plans[planName];
  assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
  const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `查看計畫「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const body = response.body as PlanBody;
  plan.version = body.version;
  return { user, plan, body };
}

async function periodByDate(world: LedgerWorld, planName: string, date: string) {
  const user = await world.user();
  const plan = world.plans[planName];
  assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
  // 每月多天的期在看板讀取時才具體化，先讀一次該月看板。
  await apiRequest("GET", "/plans", { cookie: user.cookie, query: { month: date.slice(0, 7) } });
  const [period] = await query<{ sequence: number; status: string }>(
    `SELECT sequence, status::text AS status FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND due_date = $3::date`,
    [user.ledgerId, plan.id, date],
  );
  assert.ok(period, `固定支出「${planName}」找不到 ${date} 那一次`);
  return { user, plan, period };
}

async function postByDate(world: LedgerWorld, planName: string, date: string, actualAmount?: number) {
  const { user, plan, period } = await periodByDate(world, planName, date);
  return apiRequest("POST", `/plans/${plan.id}/periods/${period.sequence}/post`, { cookie: user.cookie, body: actualAmount === undefined ? undefined : { actualAmount } });
}

function expectPeriodRows(table: DataTable) {
  return table.hashes().map((row) => {
    const status = statusByText[row["狀態"]?.trim() ?? ""];
    assert.ok(status, `狀態必須是「待處理」「已入帳」或「略過」：${row["狀態"]}`);
    return { dueDate: row["日期"]!.trim(), plannedAmount: parseAmount(row["預計金額"] ?? ""), status };
  });
}

function actualRows(periods: ApiPeriod[]) {
  return [...periods]
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate))
    .map((period) => ({ dueDate: period.dueDate, plannedAmount: period.status === "posted" ? period.transactionAmount ?? period.plannedAmount : period.plannedAmount, status: period.status }));
}

async function storedRows(ledgerId: string, planId: string, month?: string) {
  const rows = await query<{ due_date: string; planned_amount: number; status: string; amount: number | null }>(
    `SELECT to_char(pp.due_date, 'YYYY-MM-DD') AS due_date, pp.planned_amount, pp.status::text AS status, t.amount
       FROM plan_periods pp LEFT JOIN transactions t ON t.transaction_id = pp.transaction_id
      WHERE pp.ledger_id = $1 AND pp.plan_id = $2 ${month ? "AND pp.period_month = $3::date" : ""}
      ORDER BY pp.due_date`,
    month ? [ledgerId, planId, `${month}-01`] : [ledgerId, planId],
  );
  return rows.map((row) => ({ dueDate: row.due_date, plannedAmount: row.status === "posted" ? row.amount ?? row.planned_amount : row.planned_amount, status: row.status }));
}

// ── 指定日期 ──────────────────────────────────────────────

Given(
  /^"([^"]+)" 有指定日期的固定支出 "([^"]+)"：每次 ([\d,]+)，日期 (.+)$/,
  async function (this: LedgerWorld, userName: string, name: string, amount: string, dates: string) {
    await arrangeFixedPlan(this, userName, name, { plannedAmount: parseAmount(amount), dates: splitList(dates) });
  },
);

When(
  /^"([^"]+)" 建立指定日期的固定支出 "([^"]+)"：每次 ([\d,]+)、分類 "([^"]+)"、付款來源 "([^"]+)"、日期 (.+)$/,
  async function (this: LedgerWorld, userName: string, name: string, amount: string, category: string, source: string, dates: string) {
    await createFixedPlan(this, userName, name, { plannedAmount: parseAmount(amount), dates: splitList(dates) }, category, source);
  },
);

When(
  /^"([^"]+)" 建立指定日期的固定支出 "([^"]+)"：每次 ([\d,]+)、分類 "([^"]+)"、付款來源 "([^"]+)"、沒有日期$/,
  async function (this: LedgerWorld, userName: string, name: string, amount: string, category: string, source: string) {
    await createFixedPlan(this, userName, name, { plannedAmount: parseAmount(amount), dates: [] }, category, source);
  },
);

When(
  /^"([^"]+)" 建立固定支出 "([^"]+)" 時同時給每月 (\d+) 日與日期 (.+)$/,
  async function (this: LedgerWorld, userName: string, name: string, day: string, dates: string) {
    await createFixedPlan(this, userName, name, { plannedAmount: 99, dayOfMonth: Number(day), startMonth: "2026-11", dates: splitList(dates) });
  },
);

async function changeDates(world: LedgerWorld, userName: string, planName: string, body: { add?: string[]; remove?: string[] }) {
  const user = await world.user(userName);
  const plan = world.plans[planName];
  assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
  const [current] = await query<{ version: number }>(`SELECT version FROM plans WHERE plan_id = $1`, [plan.id]);
  world.beforeSnapshot = await takeSnapshot(user.ledgerId);
  world.lastResponse = await apiRequest("POST", `/plans/${plan.id}/dates`, { cookie: user.cookie, ifMatch: current!.version, body });
  if (world.lastResponse.status === 200) plan.version = (world.lastResponse.body as PlanBody).version;
}

When(/^"([^"]+)" 為 "([^"]+)" 加上日期 (.+)$/, async function (this: LedgerWorld, userName: string, planName: string, dates: string) {
  await changeDates(this, userName, planName, { add: splitList(dates) });
});

When(/^"([^"]+)" 為 "([^"]+)" 拿掉日期 (.+)$/, async function (this: LedgerWorld, userName: string, planName: string, dates: string) {
  await changeDates(this, userName, planName, { remove: splitList(dates) });
});

Given("固定支出 {string} 的 {date} 那一次已記下本次", async function (this: LedgerWorld, planName: string, date: string) {
  const response = await postByDate(this, planName, date);
  assert.equal(response.status, 201, `記下固定支出「${planName}」${date} 那一次失敗（${response.status}）：${JSON.stringify(response.body)}`);
});

Given("固定支出 {string} 的 {date} 與 {date} 那一次都已記下本次", async function (this: LedgerWorld, planName: string, first: string, second: string) {
  for (const date of [first, second]) {
    const response = await postByDate(this, planName, date);
    assert.equal(response.status, 201, `記下固定支出「${planName}」${date} 那一次失敗（${response.status}）：${JSON.stringify(response.body)}`);
  }
});

When(
  "{string} 對固定支出 {string} 的 {date} 那一次按記下本次，實際金額 {amount}",
  async function (this: LedgerWorld, userName: string, planName: string, date: string, actualAmount: number) {
    await this.user(userName);
    this.lastResponse = await postByDate(this, planName, date, actualAmount);
    assert.equal(this.lastResponse.status, 201, `記下固定支出「${planName}」${date} 那一次失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`);
  },
);

When(
  "{string} 把 {string} 從 {date} 那一次起的未來金額改為 {amount}",
  async function (this: LedgerWorld, userName: string, planName: string, date: string, newAmount: number) {
    const { plan, period } = await periodByDate(this, planName, date);
    const [current] = await query<{ version: number }>(`SELECT version FROM plans WHERE plan_id = $1`, [plan.id]);
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/amount`, {
      cookie: (await this.user(userName)).cookie,
      ifMatch: current!.version,
      body: { scope: "future", sequence: period.sequence, newAmount },
    });
    assert.equal(this.lastResponse.status, 200, `調整「${planName}」金額失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`);
  },
);

Then("固定支出 {string} 的各次如下：", async function (this: LedgerWorld, planName: string, table: DataTable) {
  const { user, plan, body } = await planDetail(this, planName);
  const expected = expectPeriodRows(table);
  assert.ok(Array.isArray(body.periods), `GET /plans/${plan.id} 回應缺少 periods`);
  assert.deepEqual(actualRows(body.periods), expected, `GET /plans/${plan.id} 中「${planName}」的各次不符`);
  assert.deepEqual(await storedRows(user.ledgerId, plan.id), expected, `plan_periods 中「${planName}」的各次不符`);
});

Then("之後加的日期預計金額為 {amount}", async function (this: LedgerWorld, amount: number) {
  const name = Object.keys(this.plans).at(-1)!;
  const { body } = await planDetail(this, name);
  assert.equal(body.plannedAmount, amount, `計畫「${name}」目前的預計金額應為 ${amount}`);
});

Then("待處理沒有 {string} 的任何一次", async function (this: LedgerWorld, planName: string) {
  const user = await this.user();
  const plan = this.plans[planName];
  assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
  const [overview, board] = await Promise.all([
    apiRequest("GET", "/overview", { cookie: user.cookie }),
    apiRequest("GET", "/plans", { cookie: user.cookie }),
  ]);
  const fixedPeriods = (overview.body as { actionItems?: { fixedPeriods?: Array<{ planId?: string }> } }).actionItems?.fixedPeriods;
  assert.ok(Array.isArray(fixedPeriods), "GET /overview 回應缺少 actionItems.fixedPeriods");
  assert.equal(fixedPeriods.some((period) => period.planId === plan.id), false, `總覽的待處理仍有「${planName}」`);
  const pending = (board.body as { pendingThisMonth?: Array<{ planId?: string }> }).pendingThisMonth;
  assert.ok(Array.isArray(pending), "GET /plans 回應缺少 pendingThisMonth");
  assert.equal(pending.some((period) => period.planId === plan.id), false, `看板的本月待處理仍有「${planName}」`);
  const [stored] = await query<{ count: number }>(
    `SELECT count(*)::int AS count FROM plan_periods WHERE plan_id = $1 AND status = 'pending' AND due_date <= $2::date`,
    [plan.id, this.today ?? "2026-11-25"],
  );
  assert.equal(stored!.count, 0, `plan_periods 中「${planName}」仍有到期的待處理`);
});

// ── 每月多天 ──────────────────────────────────────────────

When(
  /^"([^"]+)" 預覽每月 (\d+(?:、\d+)+) 日、從 (\d{4} 年 \d{1,2} 月)開始的固定支出日期$/,
  async function (this: LedgerWorld, userName: string, days: string, month: string) {
    const user = await this.user(userName);
    const params = new URLSearchParams({ daysOfMonth: dayList(days).join(","), startMonth: parseMonth(month), count: "4" });
    this.lastResponse = await apiRequest("GET", `/plans/schedule-preview?${params}`, { cookie: user.cookie });
  },
);

When(
  /^"([^"]+)" 建立固定支出 "([^"]+)"：預計金額 ([\d,]+)、分類 "([^"]+)"、付款來源 "([^"]+)"、每月 (\d+(?:、\d+)+) 日、從 (\d{4} 年 \d{1,2} 月)開始、啟用$/,
  async function (this: LedgerWorld, userName: string, name: string, amount: string, category: string, source: string, days: string, month: string) {
    await createFixedPlan(this, userName, name, { plannedAmount: parseAmount(amount), daysOfMonth: dayList(days), startMonth: parseMonth(month) }, category, source);
  },
);

When(
  /^"([^"]+)" 建立固定支出 "([^"]+)"：預計金額 ([\d,]+)、分類 "([^"]+)"、付款來源 "([^"]+)"、每月沒有選日、從 (\d{4} 年 \d{1,2} 月)開始、啟用$/,
  async function (this: LedgerWorld, userName: string, name: string, amount: string, category: string, source: string, month: string) {
    await createFixedPlan(this, userName, name, { plannedAmount: parseAmount(amount), daysOfMonth: [], startMonth: parseMonth(month) }, category, source);
  },
);

Given(
  /^"([^"]+)" 有固定支出 "([^"]+)"：每月 (\d+(?:、\d+)+) 日 ([\d,]+)，從 (\d{4} 年 \d{1,2} 月)開始，付款來源 "([^"]+)"$/,
  async function (this: LedgerWorld, userName: string, name: string, days: string, amount: string, month: string, source: string) {
    await arrangeFixedPlan(this, userName, name, { plannedAmount: parseAmount(amount), daysOfMonth: dayList(days), startMonth: parseMonth(month) }, "日用品", source);
  },
);

When(
  "{string} 以單一每月日期 {int} 日建立固定支出 {string}：預計金額 {amount}、從 {month}開始",
  async function (this: LedgerWorld, userName: string, day: number, name: string, amount: number, month: string) {
    await arrangeFixedPlan(this, userName, name, { plannedAmount: amount, dayOfMonth: day, startMonth: month });
  },
);

Then("固定支出 {string} 的 {month}各次如下：", async function (this: LedgerWorld, planName: string, month: string, table: DataTable) {
  const user = await this.user();
  const plan = this.plans[planName];
  assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
  await apiRequest("GET", "/plans", { cookie: user.cookie, query: { month } });
  const { body } = await planDetail(this, planName);
  const expected = expectPeriodRows(table);
  assert.deepEqual(actualRows((body.periods ?? []).filter((period) => period.periodMonth === month)), expected, `GET /plans/${plan.id} 中「${planName}」${month} 的各次不符`);
  assert.deepEqual(await storedRows(user.ledgerId, plan.id, month), expected, `plan_periods 中「${planName}」${month} 的各次不符`);
});

Then(/^固定支出 "([^"]+)" 的每月扣款日為 (\d+(?:、\d+)*) 日$/, async function (this: LedgerWorld, planName: string, days: string) {
  const { user, plan, body } = await planDetail(this, planName);
  assert.deepEqual(body.daysOfMonth, dayList(days), `「${planName}」的 daysOfMonth 不符`);
  const [stored] = await query<{ days_of_month: number[] }>(`SELECT days_of_month FROM plans WHERE ledger_id = $1 AND plan_id = $2`, [user.ledgerId, plan.id]);
  assert.deepEqual(stored!.days_of_month, dayList(days), `plans.days_of_month 中「${planName}」不符`);
});
