// 權威 DSL：specs/truth/features/backend/固定與分期/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest, testEndpoint } from "../support/api-client";
import { query } from "../../shared/db";
import { ensureCategory, ensurePaymentSource } from "../../shared/reference-data";
import type { LedgerWorld } from "../support/world";
import { takeSnapshot } from "../support/snapshot";
import { fixedPlanSequenceForMonth } from "../support/plan-periods";
import { parseAmount } from "../../shared/parse";

// T159 `今天是 {日期}`
// 將測試伺服器固定時鐘設為該 Asia/Taipei 日期 10:00，並回寫 world.today。
Given(
  /^今天是 (\d{4}-\d{2}-\d{2})$/,
  async function (this: LedgerWorld, date: string) {
    const taipeiIso = `${date}T10:00:00+08:00`;
    const response = await testEndpoint("PUT", "clock", { now: taipeiIso });
    assert.equal(response.status, 200, `設定測試日期「${date}」失敗（${response.status}）`);

    const body = (await response.json()) as { now?: string };
    assert.equal(body.now, new Date(taipeiIso).toISOString(), `測試時鐘未採用「${date}」的台北時間 10:00`);
    this.today = date;
  },
);

// T196 `本月待處理的期如下：`
// 依 DataTable 順序比對看板呈現結果，並以本月 pending plan_periods 核對權威資料。
Then(
  '本月待處理的期如下：',
  async function (this: LedgerWorld, table: DataTable) {
    const user = await this.user();
    const response = this.lastResponse;
    assert.ok(response, "查看固定與分期後缺少 world.lastResponse");
    assert.equal(response.status, 200, `查看固定與分期失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const month = (this.today ?? "2026-11-25").slice(0, 7);
    const expected = table.hashes().map((row) => {
      const planName = row["計畫"]?.trim();
      const periodText = row["期別"]?.trim();
      const dueDate = row["日期"]?.trim();
      const amountText = row["預計金額"]?.trim();
      assert.ok(planName, "本月待處理 DataTable 缺少計畫");
      assert.ok(periodText, "本月待處理 DataTable 缺少期別");
      assert.ok(dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate), `本月待處理 DataTable 日期格式錯誤：${dueDate}`);
      assert.ok(amountText, `本月待處理 DataTable 缺少「${planName}」的預計金額`);
      assert.equal(dueDate.slice(0, 7), month, `本月待處理 DataTable 的日期 ${dueDate} 不在本月 ${month}`);
      const installmentSequence = /^第\s*(\d+)\s*期$/.exec(periodText);
      const fixedMonth = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(periodText);
      // 每月多天與指定日期以日期指稱那一次（固定與分期/dsl.md「指定日期句型」）。
      const byDate = /^\d{4}-\d{2}-\d{2}$/.test(periodText);
      assert.ok(installmentSequence || fixedMonth || byDate, `本月待處理 DataTable 期別格式錯誤：${periodText}`);
      if (byDate) assert.equal(periodText, dueDate, `本月待處理 DataTable 以日期指稱的期別 ${periodText} 應等於日期 ${dueDate}`);
      if (fixedMonth) {
        assert.equal(`${fixedMonth[1]}-${fixedMonth[2].padStart(2, "0")}`, month,
          `本月待處理 DataTable 的固定支出期別 ${periodText} 不在本月 ${month}`);
      }
      return {
        planName,
        periodText,
        sequence: installmentSequence ? Number(installmentSequence[1]) : undefined,
        periodMonth: fixedMonth ? `${fixedMonth[1]}-${fixedMonth[2].padStart(2, "0")}` : undefined,
        dueDate,
        plannedAmount: parseAmount(amountText),
      };
    });

    const body = response.body as {
      pendingThisMonth?: Array<{
        planName?: string;
        periodMonth?: string;
        sequence?: number;
        dueDate?: string;
        plannedAmount?: number;
        status?: string;
      }>;
    };
    assert.ok(Array.isArray(body.pendingThisMonth), "GET /plans 回應缺少 pendingThisMonth 陣列");
    const apiPeriods = body.pendingThisMonth.map((period) => {
      const expectedPeriod = expected.find((item) => item.planName === period.planName);
      const periodMonth = period.periodMonth?.slice(0, 7);
      return {
        planName: period.planName,
        periodText: expectedPeriod && /^\d{4}-\d{2}-\d{2}$/.test(expectedPeriod.periodText) ? period.dueDate
          : expectedPeriod?.sequence !== undefined
          ? `第 ${period.sequence} 期`
          : periodMonth ? `${periodMonth.slice(0, 4)} 年 ${Number(periodMonth.slice(5, 7))} 月` : undefined,
        sequence: expectedPeriod?.sequence !== undefined ? period.sequence : undefined,
        periodMonth: expectedPeriod?.periodMonth !== undefined ? periodMonth : undefined,
        dueDate: period.dueDate,
        plannedAmount: period.plannedAmount,
      };
    });
    assert.deepEqual(apiPeriods, expected, "GET /plans 的 pendingThisMonth 與 DataTable 順序或內容不符");
    assert.ok(body.pendingThisMonth.every((period) => period.status === undefined || period.status === "pending"),
      "GET /plans 的 pendingThisMonth 含非待處理期");

    const stored = await query<{
      plan_name: string;
      kind: string;
      period_month: string;
      sequence: number;
      due_date: string;
      planned_amount: number;
    }>(
      `SELECT p.name AS plan_name, p.kind::text AS kind,
              to_char(pp.period_month, 'YYYY-MM') AS period_month,
              pp.sequence, to_char(pp.due_date, 'YYYY-MM-DD') AS due_date,
              pp.planned_amount
         FROM plan_periods pp
         JOIN plans p ON p.ledger_id = pp.ledger_id AND p.plan_id = pp.plan_id
        WHERE pp.ledger_id = $1 AND pp.period_month = $2::date AND pp.status = 'pending'
        ORDER BY pp.due_date, p.kind, p.name, pp.sequence`,
      [user.ledgerId, `${month}-01`],
    );
    const authoritative = stored.map((period) => ({
      planName: period.plan_name,
      periodText: /^\d{4}-\d{2}-\d{2}$/.test(expected.find((item) => item.planName === period.plan_name)?.periodText ?? "") ? period.due_date
        : period.kind === "installment"
        ? `第 ${period.sequence} 期`
        : `${period.period_month.slice(0, 4)} 年 ${Number(period.period_month.slice(5, 7))} 月`,
      sequence: period.kind === "installment" ? period.sequence : undefined,
      periodMonth: period.kind === "fixed" && !/^\d{4}-\d{2}-\d{2}$/.test(expected.find((item) => item.planName === period.plan_name)?.periodText ?? "") ? period.period_month : undefined,
      dueDate: period.due_date,
      plannedAmount: period.planned_amount,
    }));
    assert.deepEqual(authoritative, expected, "plan_periods 中本月待處理期與 DataTable 順序或內容不符");
  },
);

// T197 `計畫列表如下：`
// 依 DataTable 順序比對 GET /plans 的計畫清單，並以 plans、最新狀態歷程及計畫期別核對權威資料。
Then(
  '計畫列表如下：',
  async function (this: LedgerWorld, table: DataTable) {
    const user = await this.user();
    const response = this.lastResponse;
    assert.ok(response, "查看固定與分期後缺少 world.lastResponse");
    assert.equal(response.status, 200, `查看固定與分期失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const kindByText: Record<string, string> = { 固定支出: "fixed", 分期: "installment" };
    const statusByText: Record<string, string> = { 啟用: "active", 暫停: "paused", 結束: "ended" };
    const expected = table.hashes().map((row) => {
      const name = row["計畫"]?.trim();
      const kindText = row["類型"]?.trim();
      const statusText = row["狀態"]?.trim();
      const amountText = row["金額"]?.trim();
      assert.ok(name, "計畫列表 DataTable 缺少計畫");
      assert.ok(kindText && kindByText[kindText], `計畫列表 DataTable 類型錯誤：${kindText}`);
      assert.ok(statusText && statusByText[statusText], `計畫列表 DataTable 狀態錯誤：${statusText}`);
      assert.ok(amountText, `計畫列表 DataTable 缺少「${name}」的金額`);
      return { name, kind: kindByText[kindText], status: statusByText[statusText], amount: parseAmount(amountText) };
    });
    assert.ok(expected.length > 0, "計畫列表 DataTable 不可空白");
    assert.equal(new Set(expected.map((plan) => plan.name)).size, expected.length, "計畫列表 DataTable 不可重複計畫");

    const body = response.body as {
      plans?: Array<{ planId?: string; name?: string; kind?: string; status?: string; plannedAmount?: number | null }>;
      pendingThisMonth?: Array<{ planId?: string; plannedAmount?: number }>;
    };
    assert.ok(Array.isArray(body.plans), "GET /plans 回應缺少 plans 陣列");
    assert.ok(Array.isArray(body.pendingThisMonth), "GET /plans 回應缺少 pendingThisMonth 陣列");
    const actual = body.plans.map((plan) => {
      const amount = plan.kind === "fixed"
        ? plan.plannedAmount
        : body.pendingThisMonth?.find((period) => period.planId === plan.planId)?.plannedAmount;
      return { name: plan.name, kind: plan.kind, status: plan.status, amount };
    });
    assert.deepEqual(actual, expected, "GET /plans 的 plans 與 DataTable 順序或內容不符");

    const stored = await query<{
      plan_id: string;
      name: string;
      kind: string;
      status: string;
      amount: number;
      history_status: string | null;
      period_amount: number | null;
    }>(
      `SELECT p.plan_id, p.name, p.kind::text AS kind, p.status::text AS status,
              CASE WHEN p.kind = 'fixed' THEN p.planned_amount ELSE NULL END AS amount,
              latest.status::text AS history_status,
              (SELECT pp.planned_amount FROM plan_periods pp
                WHERE pp.ledger_id = p.ledger_id AND pp.plan_id = p.plan_id
                ORDER BY pp.sequence LIMIT 1) AS period_amount
         FROM plans p
         LEFT JOIN LATERAL (
           SELECT status FROM plan_status_changes
            WHERE ledger_id = p.ledger_id AND plan_id = p.plan_id
            ORDER BY effective_month DESC LIMIT 1
         ) latest ON true
        WHERE p.ledger_id = $1
        ORDER BY p.created_at, p.plan_id`,
      [user.ledgerId],
    );
    const authoritative = stored.map((plan) => ({
      name: plan.name,
      kind: plan.kind,
      status: plan.history_status ?? plan.status,
      amount: plan.kind === "installment" ? plan.period_amount : plan.amount,
    }));
    assert.deepEqual(authoritative, expected, "plans、狀態歷程或計畫期別與 DataTable 不符");
  },
);

// T198 `看板列出 {起月}至 {迄月}的未來預覽`
// 確認 GET /plans 的 upcoming 涵蓋指定起訖月份，不多也不少。
Then(
  "看板列出 {month}至 {month}的未來預覽",
  async function (this: LedgerWorld, startMonth: string, endMonth: string) {
    const response = this.lastResponse;
    assert.ok(response, "查看固定與分期後缺少 world.lastResponse");
    assert.equal(response.status, 200, `查看固定與分期失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const monthIndex = (month: string): number => {
      const match = /^(\d{4})-(\d{2})$/.exec(month);
      assert.ok(match && Number(match[2]) >= 1 && Number(match[2]) <= 12, `月份格式不正確：${month}`);
      return Number(match[1]) * 12 + Number(match[2]) - 1;
    };
    const startIndex = monthIndex(startMonth);
    const endIndex = monthIndex(endMonth);
    assert.ok(startIndex <= endIndex, `未來預覽起月 ${startMonth} 不得晚於迄月 ${endMonth}`);

    const expectedMonths: string[] = [];
    for (let index = startIndex; index <= endIndex; index += 1) {
      expectedMonths.push(`${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`);
    }
    const body = response.body as { upcoming?: Array<{ periodMonth?: string }> };
    assert.ok(Array.isArray(body.upcoming), "GET /plans 回應缺少 upcoming 陣列");
    const actualMonths = [...new Set(body.upcoming.map((period) => {
      const month = period.periodMonth?.slice(0, 7);
      assert.ok(month, "GET /plans 的 upcoming 項目缺少 periodMonth");
      monthIndex(month);
      return month;
    }))].sort();
    assert.deepEqual(actualMonths, expectedMonths, "GET /plans 的 upcoming 涵蓋月份與指定起訖月份不符");
  },
);

// T195 `分期 "{名稱}" 所有期數金額合計為 {金額}`
// 以 GET /plans 各期金額及 plan_periods 權威期資料核對合計，並確認等於 plans.total_amount。
Then(
  /^分期 "([^"]+)" 所有期數金額合計為 (.+)$/,
  async function (this: LedgerWorld, planName: string, amountText: string) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期「${planName}」，請先以 Given 建立`);
    assert.equal(plan.kind, "installment", `「${planName}」必須是分期計畫`);
    const expectedTotal = parseAmount(amountText);

    const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `查看分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const apiPeriods = (response.body as {
      periods?: Array<{ status: string; plannedAmount: number; transactionAmount?: number | null }>;
    }).periods;
    assert.ok(Array.isArray(apiPeriods), `GET /plans/${plan.id} 回應缺少 periods`);
    const apiTotal = apiPeriods.reduce(
      (sum, period) => sum + (period.status === "posted" ? (period.transactionAmount ?? period.plannedAmount) : period.plannedAmount),
      0,
    );
    assert.equal(apiTotal, expectedTotal, `GET /plans/${plan.id} 中分期「${planName}」各期金額合計不符`);

    const stored = await query<{
      planned_amount: number;
      status: string;
      transaction_amount: number | null;
      total_amount: number;
    }>(
      `SELECT pp.planned_amount, pp.status::text AS status,
              t.amount AS transaction_amount, p.total_amount
         FROM plan_periods pp
         JOIN plans p ON p.ledger_id = pp.ledger_id AND p.plan_id = pp.plan_id
         LEFT JOIN transactions t ON t.ledger_id = pp.ledger_id AND t.transaction_id = pp.transaction_id
        WHERE pp.ledger_id = $1 AND pp.plan_id = $2
        ORDER BY pp.sequence`,
      [user.ledgerId, plan.id],
    );
    assert.ok(stored.length > 0, `plan_periods 找不到分期「${planName}」的期別`);
    const storedTotal = stored.reduce(
      (sum, period) => sum + (period.status === "posted" ? (period.transaction_amount ?? period.planned_amount) : period.planned_amount),
      0,
    );
    assert.equal(storedTotal, expectedTotal, `plan_periods 中分期「${planName}」各期金額合計不符`);
    assert.equal(storedTotal, stored[0].total_amount, `plan_periods 中分期「${planName}」各期金額合計與 plans.total_amount 不符`);
  },
);

// T189 `"{使用者}" 已沒有名為 "{名稱}" 的計畫`
// 以計畫看板的 GET /plans 回應與 plans 權威資料表確認該名稱已不存在。
Then(
  "{string} 已沒有名為 {string} 的計畫",
  async function (this: LedgerWorld, userName: string, planName: string) {
    const user = await this.user(userName);
    const response = await apiRequest("GET", "/plans", { cookie: user.cookie });
    assert.equal(response.status, 200, `查看「${userName}」的固定與分期失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const board = response.body as { plans?: Array<{ name?: string }> };
    assert.ok(Array.isArray(board.plans), "GET /plans 回應缺少 plans 陣列");
    assert.equal(
      board.plans.some((plan) => plan.name === planName),
      false,
      `GET /plans 仍包含名為「${planName}」的計畫`,
    );

    const [stored] = await query<{ plan_id: string }>(
      "SELECT plan_id FROM plans WHERE ledger_id = $1 AND name = $2",
      [user.ledgerId, planName],
    );
    assert.equal(stored, undefined, `plans 權威資料表仍有名為「${planName}」的計畫`);
  },
);

// T190 `需要處理事項不包含 "{名稱}" 的任何一期`
// 同時檢查總覽提醒、計畫看板本月待處理期，並以計畫狀態與期資料作權威確認。
Then(
  '需要處理事項不包含 {string} 的任何一期',
  async function (this: LedgerWorld, planName: string) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);

    const [overview, board] = await Promise.all([
      apiRequest("GET", "/overview", { cookie: user.cookie }),
      apiRequest("GET", "/plans", { cookie: user.cookie }),
    ]);
    assert.equal(overview.status, 200, `查看需要處理事項失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
    const actionItems = (overview.body as {
      actionItems?: { fixedPeriods?: Array<{ planId?: string; planName?: string }> };
    }).actionItems;
    assert.ok(Array.isArray(actionItems?.fixedPeriods), "GET /overview 回應缺少 actionItems.fixedPeriods 陣列");
    assert.equal(
      actionItems.fixedPeriods.some((period) => period.planId === plan.id || period.planName === planName),
      false,
      `GET /overview 的 actionItems.fixedPeriods 仍包含「${planName}」`,
    );

    assert.equal(board.status, 200, `查看固定與分期看板失敗（${board.status}）：${JSON.stringify(board.body)}`);
    const pendingThisMonth = (board.body as {
      pendingThisMonth?: Array<{ planId?: string; planName?: string }>;
    }).pendingThisMonth;
    assert.ok(Array.isArray(pendingThisMonth), "GET /plans 回應缺少 pendingThisMonth 陣列");
    assert.equal(
      pendingThisMonth.some((period) => period.planId === plan.id || period.planName === planName),
      false,
      `GET /plans 的 pendingThisMonth 仍包含「${planName}」`,
    );

    const [stored] = await query<{ status: string; effective_month: string; pending_count: number }>(
      `SELECT p.status::text AS status,
              to_char(change.effective_month, 'YYYY-MM') AS effective_month,
              (SELECT COUNT(*)::int FROM plan_periods pp
                WHERE pp.ledger_id = p.ledger_id AND pp.plan_id = p.plan_id
                  AND pp.period_month >= change.effective_month AND pp.status = 'pending'
                  AND change.status = 'active') AS pending_count
         FROM plans p
         JOIN LATERAL (
           SELECT effective_month, status
             FROM plan_status_changes
            WHERE ledger_id = p.ledger_id AND plan_id = p.plan_id
            ORDER BY effective_month DESC LIMIT 1
         ) change ON true
        WHERE p.ledger_id = $1 AND p.plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.ok(stored, `資料庫找不到計畫「${planName}」的狀態歷程`);
    assert.equal(stored.status, "paused", `plans 權威資料表中「${planName}」應為暫停`);
    assert.equal(stored.pending_count, 0, `plan_periods 權威資料表中「${planName}」於 ${stored.effective_month} 起仍有待處理期`);
  },
);

// T187 `固定支出 "{名稱}" 的期金額如下：`
// 逐列核對 GET /plans/{planId} 的期金額與狀態，並以 plan_periods 為權威狀態。
Then(
  '固定支出 {string} 的期金額如下：',
  async function (this: LedgerWorld, planName: string, table: DataTable) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出「${planName}」，請先以 Given 建立`);
    assert.equal(plan.kind, "fixed", `「${planName}」必須是固定支出計畫`);

    const expected = table.hashes().map((row) => {
      const monthText = row["月份"]?.trim();
      const monthMatch = monthText && /^(\d{4})\s*年\s*(\d{1,2})\s*月$/.exec(monthText);
      assert.ok(monthMatch, `期金額 DataTable 的月份格式不正確：${monthText}`);
      const month = `${monthMatch[1]}-${String(Number(monthMatch[2])).padStart(2, "0")}`;
      assert.ok(Number(monthMatch[2]) >= 1 && Number(monthMatch[2]) <= 12, `月份超出範圍：${monthText}`);
      const amountText = row["金額"]?.trim();
      assert.ok(amountText && /^\d+$/.test(amountText), `期金額 DataTable 的金額必須是整數：${amountText}`);
      const statusText = row["狀態"]?.trim();
      const statusByText: Record<string, string> = { 待處理: "pending", 已入帳: "posted", 略過: "skipped" };
      const status = statusText ? statusByText[statusText] : undefined;
      assert.ok(status, `期金額 DataTable 的狀態必須是「待處理」「已入帳」或「略過」：${statusText}`);
      return { month, amount: Number(amountText), status };
    });
    assert.ok(expected.length > 0, "固定支出期金額 DataTable 不可空白");
    assert.equal(new Set(expected.map((row) => row.month)).size, expected.length, "固定支出期金額 DataTable 不可重複月份");

    const throughMonth = expected.reduce((max, row) => (row.month > max ? row.month : max), expected[0].month);
    const response = await apiRequest("GET", `/plans/${plan.id}`, {
      cookie: user.cookie,
      query: { throughMonth },
    });
    assert.equal(response.status, 200, `查看固定支出「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const periods = (response.body as {
      periods?: Array<{ sequence: number; periodMonth: string; plannedAmount: number; status: string; transactionAmount?: number | null }>;
    }).periods;
    assert.ok(Array.isArray(periods), `GET /plans/${plan.id} 回應缺少 periods`);
    const planPeriods = periods as Array<{
      sequence: number;
      periodMonth: string;
      plannedAmount: number;
      status: string;
      transactionAmount?: number | null;
    }>;

    for (const row of expected) {
      const sequence = await fixedPlanSequenceForMonth(user.ledgerId, plan.id, row.month);
      const actual = planPeriods.find((period) => period.sequence === sequence);
      assert.ok(actual, `GET /plans/${plan.id} 找不到「${planName}」${row.month} 那一期（第 ${sequence} 期）`);
      assert.deepEqual(
        { periodMonth: actual.periodMonth, amount: actual.plannedAmount, status: actual.status },
        { periodMonth: row.month, amount: row.amount, status: row.status },
        `GET /plans/${plan.id} 中固定支出「${planName}」${row.month} 的期金額或狀態不符`,
      );

      const [stored] = await query<{
        period_month: string;
        planned_amount: number;
        status: string;
        transaction_amount: number | null;
      }>(
        `SELECT to_char(pp.period_month, 'YYYY-MM') AS period_month, pp.planned_amount,
                pp.status::text AS status, t.amount AS transaction_amount
           FROM plan_periods pp
           LEFT JOIN transactions t ON t.ledger_id = pp.ledger_id AND t.transaction_id = pp.transaction_id
          WHERE pp.ledger_id = $1 AND pp.plan_id = $2 AND pp.sequence = $3`,
        [user.ledgerId, plan.id, sequence],
      );
      assert.ok(stored, `plan_periods 找不到固定支出「${planName}」${row.month} 的權威期別`);
      assert.deepEqual(
        {
          periodMonth: stored.period_month,
          amount: stored.planned_amount,
          status: stored.status,
        },
        { periodMonth: row.month, amount: row.amount, status: row.status },
        `plan_periods 中固定支出「${planName}」${row.month} 的期金額或狀態不符`,
      );
    }
  },
);

// T182 `"{使用者}" 刪除一個不存在的計畫`
// 以隨機 UUID 呼叫 DELETE /plans/{planId}，帶 If-Match 1，並確認帳本資料完全不變。
When("{string} 刪除一個不存在的計畫", async function (this: LedgerWorld, userName: string) {
  const { randomUUID } = await import("node:crypto");
  const user = await this.user(userName);
  const before = await takeSnapshot(user.ledgerId);
  this.beforeSnapshot = before;
  this.lastResponse = await apiRequest("DELETE", `/plans/${randomUUID()}`, {
    cookie: user.cookie,
    ifMatch: 1,
  });

  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(
    after,
    before,
    `刪除不存在的計畫後帳本內容不應改變（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
  );
});

// T176 `"{使用者}" 把 "{名稱}" 從 {月份}起的未來期數金額改為 {金額}`
// 從指定固定支出期起調整所有待處理期，並確認已入帳期與其交易維持原狀。
When(
  '{string} 把 {string} 從 {month}起的未來期數金額改為 {amount}',
  async function (this: LedgerWorld, userName: string, planName: string, startMonth: string, newAmount: number) {
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出計畫「${planName}」，請先建立`);

    const [planBefore] = await query<{ kind: string; start_month: string; planned_amount: number; version: number }>(
      `SELECT kind::text AS kind, to_char(start_month, 'YYYY-MM') AS start_month, planned_amount, version
         FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planBefore, `資料庫找不到計畫「${planName}」`);
    assert.equal(planBefore.kind, "fixed", `「${planName}」必須是固定支出計畫`);
    assert.equal(planBefore.version, plan.version, `計畫「${planName}」的 world 版本與資料庫不一致`);

    const startParts = /^(\d{4})-(\d{2})$/.exec(planBefore.start_month);
    const targetParts = /^(\d{4})-(\d{2})$/.exec(startMonth);
    assert.ok(startParts && targetParts, `計畫或目標月份格式不正確：${planBefore.start_month} / ${startMonth}`);
    const startIndex = Number(startParts[1]) * 12 + Number(startParts[2]) - 1;
    const targetIndex = Number(targetParts[1]) * 12 + Number(targetParts[2]) - 1;
    const sequence = targetIndex - startIndex + 1;
    assert.ok(sequence > 0, `目標月份 ${startMonth} 早於固定支出「${planName}」的開始月份`);

    const periodsBefore = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month,
              planned_amount, status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );
    const before = await takeSnapshot(user.ledgerId);
    const response = await apiRequest("POST", `/plans/${plan.id}/amount`, {
      cookie: user.cookie,
      ifMatch: planBefore.version,
      body: { scope: "future", sequence, newAmount },
    });
    this.lastResponse = response;
    assert.equal(response.status, 200, `調整固定支出「${planName}」未來期金額失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const [planAfter] = await query<{ planned_amount: number; version: number }>(
      `SELECT planned_amount, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planAfter, `調整後找不到計畫「${planName}」`);
    assert.equal(planAfter.planned_amount, newAmount, `固定支出「${planName}」計畫預計金額未更新`);
    assert.ok(planAfter.version > planBefore.version, `固定支出「${planName}」調整金額後版本應遞增`);

    const periodsAfter = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month,
              planned_amount, status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );
    const afterById = new Map(periodsAfter.map((period) => [period.period_id, period]));
    for (const oldPeriod of periodsBefore) {
      const updatedPeriod = afterById.get(oldPeriod.period_id);
      assert.ok(updatedPeriod, `調整金額時不應移除既有期 ${oldPeriod.sequence}`);
      if (oldPeriod.sequence >= sequence && oldPeriod.status === "pending") {
        assert.equal(updatedPeriod.planned_amount, newAmount, `固定支出「${planName}」第 ${oldPeriod.sequence} 期待處理金額應更新`);
      }
      if (oldPeriod.status === "posted") {
        assert.deepEqual(
          updatedPeriod,
          oldPeriod,
          `固定支出「${planName}」已入帳第 ${oldPeriod.sequence} 期不得改變`,
        );
      }
    }
    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(after.transactions, before.transactions, `調整固定支出「${planName}」未來期金額不得改變已入帳支出`);

    plan.version = planAfter.version;
    this.periods[planName] ??= {};
    for (const period of periodsAfter) {
      if (this.periods[planName][period.period_month]) {
        this.periods[planName][period.period_month].plannedAmount = period.planned_amount;
      }
    }
  },
);

// T177 `"{使用者}" 把 "{名稱}" {月份}那一期的金額只改本次為 {金額}`
// 僅調整指定固定支出期別；成功時其他期與計畫金額維持原值，失敗時期別與計畫均不變。
When(
  '{string} 把 {string} {int} 年 {int} 月那一期的金額只改本次為 {amount}',
  async function (
    this: LedgerWorld,
    userName: string,
    planName: string,
    year: number,
    monthNumber: number,
    newAmount: number,
  ) {
    assert.ok(monthNumber >= 1 && monthNumber <= 12, `月份超出範圍：${monthNumber}`);
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出計畫「${planName}」，請先建立`);
    const month = `${year}-${String(monthNumber).padStart(2, "0")}`;
    const [planBefore] = await query<{ planned_amount: number; version: number }>(
      `SELECT planned_amount, version FROM plans WHERE ledger_id = $1 AND plan_id = $2 AND kind = 'fixed'`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planBefore, `找不到固定支出「${planName}」的權威計畫`);
    const periodsBefore = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month, planned_amount,
              status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );
    const target = periodsBefore.find((period) => period.period_month === month);
    assert.ok(target, `固定支出「${planName}」找不到 ${month} 的期`);
    const beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = beforeSnapshot;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/amount`, {
      cookie: user.cookie,
      ifMatch: planBefore.version,
      body: { scope: "this_period", sequence: target.sequence, newAmount },
    });

    const planAfterRows = await query<{ planned_amount: number; version: number }>(
      `SELECT planned_amount, version FROM plans WHERE ledger_id = $1 AND plan_id = $2 AND kind = 'fixed'`,
      [user.ledgerId, plan.id],
    );
    const periodsAfter = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month, planned_amount,
              status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );

    if (this.lastResponse.status === 200) {
      assert.equal(periodsAfter.length, periodsBefore.length, "只改本次不得新增或移除期別");
      assert.deepEqual(
        periodsAfter.map(({ period_id, sequence, period_month, planned_amount, status, transaction_id }) => ({
          period_id, sequence, period_month, planned_amount: period_month === month ? newAmount : planned_amount,
          status, transaction_id,
        })),
        periodsBefore.map(({ period_id, sequence, period_month, planned_amount, status, transaction_id }) => ({
          period_id, sequence, period_month, planned_amount: period_month === month ? newAmount : planned_amount, status, transaction_id,
        })),
        `固定支出「${planName}」只改 ${month} 一期時其他期應維持不變`,
      );
      assert.equal(planAfterRows[0]?.planned_amount, planBefore.planned_amount, "只改本次不得修改固定支出的預計金額");
      assert.ok((planAfterRows[0]?.version ?? 0) > planBefore.version, "只改本次成功後計畫版本應遞增");
      plan.version = planAfterRows[0]!.version;
      (this.periods[planName] ??= {})[month] = {
        id: target.period_id, sequence: target.sequence, status: target.status, plannedAmount: newAmount,
      };
    } else {
      assert.deepEqual(periodsAfter, periodsBefore, "只改本次遭拒後固定支出各期不得改變");
      assert.deepEqual(planAfterRows[0], planBefore, "只改本次遭拒後固定支出計畫不得改變");
    }
  },
);

// T178 `"{使用者}" 把 "{名稱}" 第 {期別} 期的金額只改本次為 {金額}`
// 僅調整指定分期期別；成功時差額由最後一期吸收且計畫總額不變，遭拒時各期與計畫維持原狀。
When(
  '{string} 把 {string} 第 {int} 期的金額只改本次為 {amount}',
  async function (this: LedgerWorld, userName: string, planName: string, sequence: number, newAmount: number) {
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期計畫「${planName}」，請先建立`);
    const [planBefore] = await query<{ kind: string; total_amount: number; version: number }>(
      `SELECT kind::text AS kind, total_amount, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planBefore, `資料庫找不到計畫「${planName}」`);
    assert.equal(planBefore.kind, "installment", `「${planName}」必須是分期計畫`);
    assert.equal(planBefore.version, plan.version, `計畫「${planName}」的 world 版本與資料庫不一致`);

    const periodsBefore = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month, planned_amount,
              status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );
    const target = periodsBefore.find((period) => period.sequence === sequence);
    assert.ok(target, `分期「${planName}」找不到第 ${sequence} 期`);
    const beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = beforeSnapshot;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/amount`, {
      cookie: user.cookie,
      ifMatch: planBefore.version,
      body: { scope: "this_period", sequence, newAmount },
    });

    const [planAfter] = await query<{ kind: string; total_amount: number; version: number }>(
      `SELECT kind::text AS kind, total_amount, version FROM plans WHERE ledger_id = $1 AND plan_id = $2 AND kind = 'installment'`,
      [user.ledgerId, plan.id],
    );
    const periodsAfter = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month, planned_amount,
              status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );
    const afterSnapshot = await takeSnapshot(user.ledgerId);

    if (this.lastResponse.status === 200) {
      assert.equal(periodsAfter.length, periodsBefore.length, "只改本次不得新增或移除分期期別");
      const last = periodsBefore.at(-1);
      assert.ok(last, `分期「${planName}」沒有任何期別`);
      const amountDelta = newAmount - target.planned_amount;
      const expectedAmounts = periodsBefore.map((period) =>
        period.sequence === sequence ? newAmount
          : period.sequence === last.sequence && sequence !== last.sequence ? period.planned_amount - amountDelta
            : period.planned_amount,
      );
      assert.deepEqual(
        periodsAfter.map(({ period_id, sequence: periodSequence, period_month, planned_amount, status, transaction_id }) => ({
          period_id, sequence: periodSequence, period_month, planned_amount, status, transaction_id,
        })),
        periodsBefore.map(({ period_id, sequence: periodSequence, period_month, status, transaction_id }, index) => ({
          period_id, sequence: periodSequence, period_month, planned_amount: expectedAmounts[index], status, transaction_id,
        })),
        `分期「${planName}」只改第 ${sequence} 期時，僅該期及最後一期可因差額調整`,
      );
      assert.equal(planAfter?.total_amount, planBefore.total_amount, "只改本次不得改變分期計畫總金額");
      assert.equal(periodsAfter.reduce((sum, period) => sum + period.planned_amount, 0), planBefore.total_amount,
        "分期各期金額合計必須維持計畫總金額");
      assert.ok((planAfter?.version ?? 0) > planBefore.version, "只改本次成功後計畫版本應遞增");
      assert.deepEqual(afterSnapshot.transactions, beforeSnapshot.transactions, "只改本次不得新增或修改交易");
      plan.version = planAfter!.version;
      this.periods[planName] = Object.fromEntries(periodsAfter.map((period) => [period.period_month, {
        id: period.period_id, sequence: period.sequence, plannedAmount: period.planned_amount, status: period.status,
      }]));
    } else {
      assert.deepEqual(periodsAfter, periodsBefore, "只改本次遭拒後分期各期不得改變");
      assert.deepEqual(planAfter, planBefore, "只改本次遭拒後分期計畫不得改變");
      assert.deepEqual(afterSnapshot, beforeSnapshot, "只改本次遭拒後帳本內容不得改變");
    }
  },
);

// T174 `"{使用者}" 把 {日期} 的支出 "{項目}" 連到固定支出 "{名稱}" 的 {月份}那一期`
// 連結既有交易至固定支出期別；不新增交易，並驗證同一交易只連到這一期。
When(
  '{string} 把 {int}-{int}-{int} 的支出 {string} 連到固定支出 {string} 的 {int} 年 {int} 月那一期',
  async function (
    this: LedgerWorld,
    userName: string,
    year: number,
    monthNumber: number,
    day: number,
    title: string,
    planName: string,
    periodYear: number,
    periodMonth: number,
  ) {
    assert.ok(monthNumber >= 1 && monthNumber <= 12, `日期月份超出範圍：${monthNumber}`);
    assert.ok(day >= 1 && day <= 31, `日期超出範圍：${day}`);
    assert.ok(periodMonth >= 1 && periodMonth <= 12, `期別月份超出範圍：${periodMonth}`);
    const date = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const month = `${periodYear}-${String(periodMonth).padStart(2, "0")}`;
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出計畫「${planName}」，請先建立`);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到支出「${title}」，請先建立`);

    const [period] = await query<{ period_id: string; sequence: number; status: string; transaction_id: string | null }>(
      `SELECT period_id, sequence, status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND period_month = $3::date`,
      [user.ledgerId, plan.id, `${month}-01`],
    );
    assert.ok(period, `固定支出「${planName}」找不到 ${month} 的期`);
    const [transactionBefore] = await query<{ transaction_id: string; title: string; kind: string; transaction_date: string; version: number }>(
      `SELECT transaction_id, title, kind::text AS kind, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(transactionBefore, `找不到支出「${title}」的權威交易`);
    assert.equal(transactionBefore.transaction_date, date, `支出「${title}」記帳日期不符`);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/periods/${period.sequence}/link`, {
      cookie: user.cookie,
      body: { transactionId: transaction.id },
    });
    const after = await takeSnapshot(user.ledgerId);

    if (this.lastResponse.status === 200) {
      const [linkedPeriod] = await query<{ status: string; transaction_id: string | null }>(
        `SELECT status::text AS status, transaction_id FROM plan_periods WHERE ledger_id = $1 AND period_id = $2`,
        [user.ledgerId, period.period_id],
      );
      assert.deepEqual(linkedPeriod, { status: "posted", transaction_id: transaction.id }, "固定支出期別應指向既有支出");
      const [linkCount] = await query<{ count: string }>(
        `SELECT count(*)::text AS count FROM plan_periods WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transaction.id],
      );
      assert.equal(Number(linkCount?.count), 1, "既有支出只能連到一期");
      const [transactionAfter] = await query<{ transaction_id: string; title: string; kind: string; transaction_date: string; version: number }>(
        `SELECT transaction_id, title, kind::text AS kind, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transaction.id],
      );
      assert.deepEqual(transactionAfter, transactionBefore, "連結固定期別不得修改或複製既有支出");
      assert.equal(after.transactions.length, before.transactions.length, "連結既有支出不得新增交易");
      (this.periods[planName] ??= {})[month] = { id: period.period_id, sequence: period.sequence, transactionId: transaction.id, status: "posted" };
      transaction.version = transactionAfter.version;
    } else {
      assert.deepEqual(after.plan_periods, before.plan_periods, "連結遭拒後期別不得改變");
      assert.deepEqual(after.transactions, before.transactions, "連結遭拒後交易不得改變");
    }
  },
);

// T175 `"{使用者}" 略過固定支出 "{名稱}" 的 {月份}那一期`
// 略過固定支出的一期；成功只將目標期改為 skipped，不影響其他期或新增交易。
When(
  "{string} 略過固定支出 {string} 的 {month}那一期",
  async function (this: LedgerWorld, userName: string, planName: string, month: string) {
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出計畫「${planName}」，請先建立`);
    const [period] = await query<{ period_id: string; sequence: number; status: string; transaction_id: string | null }>(
      `SELECT period_id, sequence, status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND period_month = $3::date`,
      [user.ledgerId, plan.id, `${month}-01`],
    );
    assert.ok(period, `固定支出「${planName}」找不到 ${month} 的期`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/periods/${period.sequence}/skip`, {
      cookie: user.cookie,
    });
    const after = await takeSnapshot(user.ledgerId);

    if (this.lastResponse.status === 200) {
      const result = this.lastResponse.body as {
        period?: { periodId?: string; sequence?: number; status?: string };
        transaction?: unknown;
      };
      assert.equal(result.period?.periodId, period.period_id, "略過固定支出回應期別識別不符");
      assert.equal(result.period?.sequence, period.sequence, "略過固定支出回應期別序號不符");
      assert.equal(result.period?.status, "skipped", "略過固定支出回應期別狀態應為 skipped");
      assert.equal(result.transaction, null, "略過固定支出不得建立交易");

      const [skippedPeriod] = await query<{ status: string; transaction_id: string | null }>(
        `SELECT status::text AS status, transaction_id FROM plan_periods WHERE ledger_id = $1 AND period_id = $2`,
        [user.ledgerId, period.period_id],
      );
      assert.deepEqual(skippedPeriod, { status: "skipped", transaction_id: null }, "固定支出期別權威狀態不符");
      assert.deepEqual(after.plans, before.plans, "略過一期不得修改計畫");
      assert.deepEqual(
        after.plan_periods.filter((row) => row.period_id !== period.period_id),
        before.plan_periods.filter((row) => row.period_id !== period.period_id),
        "略過一期不得影響其他固定支出期別",
      );
      assert.deepEqual(after.transactions, before.transactions, "略過固定支出不得新增交易");
      (this.periods[planName] ??= {})[month] = { id: period.period_id, sequence: period.sequence, status: "skipped" };
    } else {
      assert.deepEqual(after.plan_periods, before.plan_periods, "略過遭拒後期別不得改變");
      assert.deepEqual(after.transactions, before.transactions, "略過遭拒後交易不得改變");
      assert.deepEqual(after.plans, before.plans, "略過遭拒後計畫不得改變");
    }
  },
);

// T172 `"{使用者}" 對分期 "{名稱}" 的第 {期別} 期按記下本次`
// 使用預計金額記下分期當期，驗證期別連到 installment_plan 支出；遭拒時帳本不變。
When(
  "{string} 對分期 {string} 的第 {int} 期按記下本次",
  async function (this: LedgerWorld, userName: string, planName: string, sequence: number) {
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期計畫「${planName}」，請先建立`);
    const [period] = await query<{
      period_id: string;
      status: string;
      planned_amount: number;
      transaction_id: string | null;
    }>(
      `SELECT period_id, status::text AS status, planned_amount, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    assert.ok(period, `分期「${planName}」第 ${sequence} 期不存在`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/periods/${sequence}/post`, {
      cookie: user.cookie,
    });
    const after = await takeSnapshot(user.ledgerId);

    if (this.lastResponse.status === 201) {
      const result = this.lastResponse.body as {
        period?: { periodId?: string; sequence?: number; status?: string; transactionId?: string };
        transaction?: { transactionId?: string; amount?: number };
      };
      assert.equal(result.period?.periodId, period.period_id, "分期回應期別識別不符");
      assert.equal(result.period?.sequence, sequence, "分期回應期別序號不符");
      assert.equal(result.period?.status, "posted", "分期回應期別狀態應為 posted");
      assert.ok(result.transaction?.transactionId, "分期成功回應缺少交易識別");

      const [postedPeriod] = await query<{ status: string; transaction_id: string | null }>(
        `SELECT status::text AS status, transaction_id
           FROM plan_periods WHERE ledger_id = $1 AND period_id = $2`,
        [user.ledgerId, period.period_id],
      );
      assert.deepEqual(
        postedPeriod,
        { status: "posted", transaction_id: result.transaction.transactionId },
        `分期「${planName}」第 ${sequence} 期未連到入帳交易`,
      );
      const [transaction] = await query<{
        kind: string;
        amount: number;
        created_via: string;
      }>(
        `SELECT kind::text AS kind, amount, created_via::text AS created_via
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, result.transaction.transactionId],
      );
      assert.deepEqual(
        transaction,
        { kind: "expense", amount: period.planned_amount, created_via: "installment_plan" },
        `分期「${planName}」第 ${sequence} 期的入帳交易內容不符`,
      );
      assert.equal(result.transaction.amount, period.planned_amount, "分期入帳金額應等於預計金額");
      assert.equal(after.transactions.length, before.transactions.length + 1, "記下分期當期應只新增一筆交易");
      this.transactions[`${planName} 第 ${sequence} 期`] = {
        id: result.transaction.transactionId,
        version: 1,
        periodId: period.period_id,
      };
      this.periods[planName] ??= {};
      this.periods[planName][String(sequence)] = {
        id: period.period_id,
        sequence,
        transactionId: result.transaction.transactionId,
        status: "posted",
      };
    } else {
      assert.deepEqual(after.plan_periods, before.plan_periods, "分期記下本次遭拒後期別不得改變");
      assert.deepEqual(after.transactions, before.transactions, "分期記下本次遭拒後不得新增交易");
    }
  },
);

// T171 `"{使用者}" 對固定支出 "{名稱}" 的 {月份}那一期按記下本次`
// 記下操作前後的計畫期別與交易，確保成功新增一筆 fixed_plan 支出並連回該期，遭拒時帳本不變。
When(
  '{string} 對固定支出 {string} 的 {int} 年 {int} 月那一期按記下本次',
  async function (this: LedgerWorld, userName: string, planName: string, year: number, monthNumber: number) {
    assert.ok(monthNumber >= 1 && monthNumber <= 12, `月份超出範圍：${monthNumber}`);
    const month = `${year}-${String(monthNumber).padStart(2, "0")}`;
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出計畫「${planName}」，請先建立`);
    const [period] = await query<{
      period_id: string;
      sequence: number;
      status: string;
      planned_amount: number;
      due_date: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, status::text AS status, planned_amount,
              to_char(due_date, 'YYYY-MM-DD') AS due_date, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND period_month = $3::date`,
      [user.ledgerId, plan.id, `${month}-01`],
    );
    assert.ok(period, `固定支出「${planName}」找不到 ${month} 的期`);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/periods/${period.sequence}/post`, {
      cookie: user.cookie,
      // apiRequest 會產生新的 Idempotency-Key。
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status === 201) {
      const result = this.lastResponse.body as {
        period?: { periodId?: string; sequence?: number; status?: string; transactionId?: string };
        transaction?: { transactionId?: string; amount?: number };
        plan?: { version?: number };
      };
      assert.equal(result.period?.periodId, period.period_id, "回應期別識別不符");
      assert.equal(result.period?.sequence, period.sequence, "回應期別序號不符");
      assert.equal(result.period?.status, "posted", "回應期別狀態應為 posted");
      const transactionId = result.transaction?.transactionId;
      assert.ok(transactionId, "成功回應缺少交易識別");
      const [postedPeriod] = await query<{ status: string; transaction_id: string | null }>(
        `SELECT status::text AS status, transaction_id FROM plan_periods WHERE ledger_id = $1 AND period_id = $2`,
        [user.ledgerId, period.period_id],
      );
      assert.deepEqual(postedPeriod, { status: "posted", transaction_id: transactionId }, "固定支出期別未連到新交易");
      const [transaction] = await query<{
        title: string; kind: string; amount: number; transaction_date: string; created_via: string;
      }>(
        `SELECT title, kind::text AS kind, amount, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
                created_via::text AS created_via
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.deepEqual(transaction, {
        title: planName, kind: "expense", amount: period.planned_amount,
        transaction_date: period.due_date, created_via: "fixed_plan",
      }, "固定支出入帳交易內容不符");
      assert.equal(after.transactions.length, before.transactions.length + 1, "成功應只新增一筆交易");
      this.transactions[`${planName} ${month}`] = { id: transactionId, version: 1, periodId: period.period_id };
      this.transactions[planName] = { id: transactionId, version: 1, periodId: period.period_id, month };
      this.periods[planName] ??= {};
      this.periods[planName][month] = { id: period.period_id, sequence: period.sequence, transactionId, status: "posted" };
      if (typeof result.plan?.version === "number") plan.version = result.plan.version;
    } else {
      assert.deepEqual(after.plan_periods, before.plan_periods, "操作遭拒後固定支出期別不得改變");
      assert.deepEqual(after.transactions, before.transactions, "操作遭拒後交易不得改變");
    }
  },
);

// T167 `"{使用者}" 建立一筆沒有填 "{欄位}" 的固定支出`
// 其他欄位沿用「影音訂閱」範例，只省略指定欄位；遭拒後不應新增計畫或期別。
When(
  "{string} 建立一筆沒有填 {string} 的固定支出",
  async function (this: LedgerWorld, userName: string, missingField: string) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "娛樂", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
    const body: Record<string, unknown> = {
      name: "影音訂閱",
      plannedAmount: 99,
      categoryId,
      paymentSourceId,
      dayOfMonth: 31,
      startMonth: "2026-11",
      status: "active",
    };
    const fieldByName: Record<string, string> = {
      名稱: "name",
      預計金額: "plannedAmount",
      分類: "categoryId",
      付款來源: "paymentSourceId",
      每月日期: "dayOfMonth",
      扣款日: "dayOfMonth",
      開始月份: "startMonth",
    };
    const omittedKey = fieldByName[missingField];
    assert.ok(omittedKey, `T167 未支援省略欄位「${missingField}」`);
    delete body[omittedKey];

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/plans/fixed", {
      cookie: user.cookie,
      body,
    });
    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(after.plans, this.beforeSnapshot.plans, `缺少「${missingField}」時不得新增固定支出計畫`);
    assert.deepEqual(after.plan_periods, this.beforeSnapshot.plan_periods, `缺少「${missingField}」時不得新增任何計畫期別`);
  },
);

// T168 `"{使用者}" 建立分期 "{名稱}"：總金額 {金額}、{期數} 期、從 {月份}開始、分類 "{分類}"、已處理 {已處理期數} 期`
// 建立分期時帶 carryOver.processedPeriods，但刻意不帶 backfillTransactions；若已處理期數大於 0，服務應要求明確選擇是否補建。
When(
  "{string} 建立分期 {string}：總金額 {amount}、{int} 期、從 {month}開始、分類 {string}、已處理 {int} 期",
  async function (
    this: LedgerWorld,
    userName: string,
    planName: string,
    totalAmount: number,
    totalPeriods: number,
    startMonth: string,
    categoryName: string,
    processedPeriods: number,
  ) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;

    this.lastResponse = await apiRequest("POST", "/plans/installments", {
      cookie: user.cookie,
      body: {
        name: planName,
        totalAmount,
        totalPeriods,
        startMonth,
        // DSL 未提供扣款日，但 contract 要求該欄位；此建立情境沿用測試預設每月 1 日。
        dayOfMonth: 1,
        categoryId,
        paymentSourceId,
        paymentMethod: "credit_card",
        carryOver: { processedPeriods },
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(after.transactions, before.transactions, `建立分期「${planName}」不得新增任何交易`);

    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.equal(this.lastResponse.status, 201, `建立分期「${planName}」應回 201`);
      const created = this.lastResponse.body as {
        planId?: string;
        kind?: string;
        name?: string;
        status?: string;
        totalAmount?: number;
        totalPeriods?: number;
        startMonth?: string;
        dayOfMonth?: number;
        version?: number;
      };
      assert.ok(created.planId, `建立分期「${planName}」回應缺少 planId`);
      assert.deepEqual(
        {
          kind: created.kind,
          name: created.name,
          status: created.status,
          totalAmount: created.totalAmount,
          totalPeriods: created.totalPeriods,
          startMonth: created.startMonth,
          dayOfMonth: created.dayOfMonth,
        },
        {
          kind: "installment",
          name: planName,
          status: "active",
          totalAmount,
          totalPeriods,
          startMonth,
          dayOfMonth: 1,
        },
        `建立分期「${planName}」回應內容不符`,
      );

      const [stored] = await query<{
        plan_id: string;
        kind: string;
        name: string;
        status: string;
        total_amount: number;
        total_periods: number;
        start_month: string;
        day_of_month: number;
        version: number;
      }>(
        `SELECT plan_id, kind::text AS kind, name, status::text AS status, total_amount, total_periods,
                to_char(start_month, 'YYYY-MM') AS start_month, days_of_month[1] AS day_of_month, version
           FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
        [user.ledgerId, created.planId],
      );
      assert.ok(stored, `資料庫找不到新建的分期「${planName}」`);
      assert.deepEqual(
        {
          kind: stored.kind,
          name: stored.name,
          status: stored.status,
          totalAmount: stored.total_amount,
          totalPeriods: stored.total_periods,
          startMonth: stored.start_month,
          dayOfMonth: stored.day_of_month,
        },
        {
          kind: "installment",
          name: planName,
          status: "active",
          totalAmount,
          totalPeriods,
          startMonth,
          dayOfMonth: 1,
        },
        `分期「${planName}」的權威狀態不符`,
      );

      const periods = await query<{
        period_id: string;
        sequence: number;
        period_month: string;
        planned_amount: number;
        status: string;
        posting_method: string | null;
        transaction_id: string | null;
      }>(
        `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month, planned_amount,
                status::text AS status, posting_method::text AS posting_method, transaction_id::text AS transaction_id
           FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
        [user.ledgerId, created.planId],
      );
      assert.equal(periods.length, totalPeriods, `分期「${planName}」應具體化 ${totalPeriods} 期`);
      assert.deepEqual(
        periods.map((period) => period.sequence),
        Array.from({ length: totalPeriods }, (_, index) => index + 1),
        `分期「${planName}」期別序號不連續`,
      );
      assert.equal(
        periods.reduce((sum, period) => sum + period.planned_amount, 0),
        totalAmount,
        `分期「${planName}」各期金額合計不等於總金額`,
      );
      for (const period of periods) {
        const expectedMonth = new Date(`${startMonth}-01T00:00:00Z`);
        expectedMonth.setUTCMonth(expectedMonth.getUTCMonth() + period.sequence - 1);
        const periodMonth = `${expectedMonth.getUTCFullYear()}-${String(expectedMonth.getUTCMonth() + 1).padStart(2, "0")}`;
        assert.equal(period.period_month, periodMonth, `分期「${planName}」第 ${period.sequence} 期月份不符`);
        assert.notEqual(period.status, "posted", `未選擇補建的分期「${planName}」不應建立已入帳期`);
        assert.equal(period.posting_method, null, `分期「${planName}」第 ${period.sequence} 期不應有入帳方式`);
        assert.equal(period.transaction_id, null, `分期「${planName}」第 ${period.sequence} 期不應連到交易`);
      }

      assert.equal(after.plans.length, before.plans.length + 1, `成功建立分期「${planName}」應新增一筆計畫`);
      this.plans[planName] = { id: created.planId, version: stored.version, kind: "installment" };
      this.periods[planName] = Object.fromEntries(
        periods.map((period) => [period.period_month, {
          id: period.period_id,
          sequence: period.sequence,
          plannedAmount: period.planned_amount,
          status: period.status,
        }]),
      );
    } else {
      assert.deepEqual(after.plans, before.plans, `建立分期「${planName}」遭拒後不得新增或修改計畫`);
      assert.deepEqual(after.plan_periods, before.plan_periods, `建立分期「${planName}」遭拒後不得新增期別`);
    }
  },
);

// T170 `"{使用者}" 建立分期 "{名稱}"：總金額 {金額}、{期數} 期、從 {月份}開始，各期金額指定為 {各期金額}`
// 以 `、` 切分各期金額；每期金額允許千分位逗號。成功時核對計畫及每一期（含最後一期）的權威金額與參照；遭拒時不得留下計畫或期別。
When(
  /^"([^"]+)" 建立分期 "([^"]+)"：總金額 (\d[\d,]*)、(\d+) 期、從 (\d{4}) 年 (\d{1,2}) 月開始，各期金額指定為 (.+)$/,
  async function (
    this: LedgerWorld,
    userName: string,
    planName: string,
    totalAmountText: string,
    totalPeriodsText: string,
    startYearText: string,
    startMonthText: string,
    periodAmountsText: string,
  ) {
    const totalAmount = Number(totalAmountText.replaceAll(",", ""));
    const totalPeriods = Number(totalPeriodsText);
    const startMonth = `${startYearText}-${String(Number(startMonthText)).padStart(2, "0")}`;
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "3C", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
    const periodAmounts = periodAmountsText.split("、").map((value) => {
      const normalized = value.trim().replaceAll(",", "");
      assert.match(normalized, /^\d+$/, `各期金額「${value}」不是整數`);
      return Number(normalized);
    });
    assert.equal(periodAmounts.length, totalPeriods, `分期「${planName}」指定 ${periodAmounts.length} 筆金額，應為 ${totalPeriods} 筆`);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;

    this.lastResponse = await apiRequest("POST", "/plans/installments", {
      cookie: user.cookie,
      body: {
        name: planName,
        totalAmount,
        totalPeriods,
        startMonth,
        dayOfMonth: 1,
        categoryId,
        paymentSourceId,
        paymentMethod: "credit_card",
        periodAmounts,
        carryOver: { processedPeriods: 0 },
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(after.transactions, before.transactions, `建立分期「${planName}」不得新增任何交易`);
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.equal(this.lastResponse.status, 201, `建立分期「${planName}」應回 201`);
      const created = this.lastResponse.body as {
        planId?: string;
        kind?: string;
        name?: string;
        status?: string;
        totalAmount?: number;
        totalPeriods?: number;
        startMonth?: string;
        version?: number;
      };
      assert.ok(created.planId, `建立分期「${planName}」回應缺少 planId`);
      assert.deepEqual(
        { kind: created.kind, name: created.name, status: created.status, totalAmount: created.totalAmount, totalPeriods: created.totalPeriods, startMonth: created.startMonth },
        { kind: "installment", name: planName, status: "active", totalAmount, totalPeriods, startMonth },
        `建立分期「${planName}」回應內容不符`,
      );

      const [stored] = await query<{ plan_id: string; kind: string; name: string; status: string; total_amount: number; total_periods: number; start_month: string; version: number }>(
        `SELECT plan_id, kind::text AS kind, name, status::text AS status, total_amount, total_periods,
                to_char(start_month, 'YYYY-MM') AS start_month, version
           FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
        [user.ledgerId, created.planId],
      );
      assert.ok(stored, `資料庫找不到新建的分期「${planName}」`);
      assert.deepEqual(
        { planId: stored.plan_id, kind: stored.kind, name: stored.name, status: stored.status, totalAmount: stored.total_amount, totalPeriods: stored.total_periods, startMonth: stored.start_month },
        { planId: created.planId, kind: "installment", name: planName, status: "active", totalAmount, totalPeriods, startMonth },
        `分期「${planName}」的權威狀態不符`,
      );

      const periods = await query<{ period_id: string; sequence: number; period_month: string; planned_amount: number; status: string; transaction_id: string | null }>(
        `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month, planned_amount,
                status::text AS status, transaction_id::text AS transaction_id
           FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
        [user.ledgerId, created.planId],
      );
      assert.equal(periods.length, totalPeriods, `分期「${planName}」應具體化 ${totalPeriods} 期`);
      assert.deepEqual(periods.map((period) => period.sequence), Array.from({ length: totalPeriods }, (_, index) => index + 1), `分期「${planName}」期別序號不連續`);
      assert.deepEqual(periods.map((period) => period.planned_amount), periodAmounts, `分期「${planName}」各期金額與指定順序不符（含最後一期）`);
      assert.equal(periods.reduce((sum, period) => sum + period.planned_amount, 0), totalAmount, `分期「${planName}」各期金額合計不等於總金額`);
      for (const period of periods) {
        const month = new Date(`${startMonth}-01T00:00:00Z`);
        month.setUTCMonth(month.getUTCMonth() + period.sequence - 1);
        const expectedMonth = `${month.getUTCFullYear()}-${String(month.getUTCMonth() + 1).padStart(2, "0")}`;
        assert.equal(period.period_month, expectedMonth, `分期「${planName}」第 ${period.sequence} 期月份不符`);
        assert.equal(period.status, "pending", `分期「${planName}」第 ${period.sequence} 期應為 pending`);
        assert.equal(period.transaction_id, null, `分期「${planName}」第 ${period.sequence} 期不應連到交易`);
      }
      assert.equal(after.plans.length, before.plans.length + 1, `成功建立分期「${planName}」應新增一筆計畫`);
      this.plans[planName] = { id: created.planId, version: stored.version, kind: "installment" };
      this.periods[planName] = Object.fromEntries(periods.map((period) => [period.period_month, {
        id: period.period_id,
        sequence: period.sequence,
        plannedAmount: period.planned_amount,
        status: period.status,
      }]));
    } else {
      assert.deepEqual(after.plans, before.plans, `建立分期「${planName}」遭拒後不得新增或修改計畫`);
      assert.deepEqual(after.plan_periods, before.plan_periods, `建立分期「${planName}」遭拒後不得新增期別`);
    }
  },
);

// T169 `"{使用者}" 建立分期 "{名稱}"：總金額 {金額}、{期數} 期、從 {月份}開始、分類 "{分類}"、已處理 {已處理期數} 期，選擇{補建選擇}`
// 明確將「補建／不補建」映射為 carryOver.backfillTransactions，並驗證前 N 期的接續標記或補建交易。
When(
  '{string} 建立分期 {string}：總金額 {amount}、{int} 期、從 {month}開始、分類 {string}、已處理 {int} 期，選擇{word}',
  async function (
    this: LedgerWorld,
    userName: string,
    planName: string,
    totalAmount: number,
    totalPeriods: number,
    startMonth: string,
    categoryName: string,
    processedPeriods: number,
    backfillChoice: string,
  ) {
    assert.ok(["補建", "不補建"].includes(backfillChoice), `補建選擇只能是「補建」或「不補建」，收到「${backfillChoice}」`);

    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const backfillTransactions = backfillChoice === "補建";

    this.lastResponse = await apiRequest("POST", "/plans/installments", {
      cookie: user.cookie,
      body: {
        name: planName,
        totalAmount,
        totalPeriods,
        startMonth,
        // 分期句型沒有扣款日欄位；沿用建立分期的契約測試預設值。
        dayOfMonth: 1,
        categoryId,
        paymentSourceId,
        paymentMethod: "credit_card",
        carryOver: { processedPeriods, backfillTransactions },
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status < 200 || this.lastResponse.status >= 300) {
      assert.deepEqual(after.plans, before.plans, `建立分期「${planName}」遭拒後計畫不得變動`);
      assert.deepEqual(after.plan_periods, before.plan_periods, `建立分期「${planName}」遭拒後期數不得變動`);
      assert.deepEqual(after.transactions, before.transactions, `建立分期「${planName}」遭拒後收支不得變動`);
      return;
    }

    assert.equal(this.lastResponse.status, 201, `建立分期「${planName}」應回 201`);
    const created = this.lastResponse.body as { planId?: string; version?: number };
    assert.ok(created.planId, `建立分期「${planName}」回應缺少 planId`);

    const [plan] = await query<{
      plan_id: string;
      kind: string;
      name: string;
      total_amount: number;
      total_periods: number;
      start_month: string;
      version: number;
    }>(
      `SELECT plan_id, kind::text AS kind, name, total_amount, total_periods,
              to_char(start_month, 'YYYY-MM') AS start_month, version
         FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, created.planId],
    );
    assert.ok(plan, `資料庫找不到新建的分期「${planName}」`);
    assert.deepEqual(
      { kind: plan.kind, name: plan.name, totalAmount: plan.total_amount, totalPeriods: plan.total_periods, startMonth: plan.start_month },
      { kind: "installment", name: planName, totalAmount, totalPeriods, startMonth },
      `分期「${planName}」的權威狀態不符`,
    );

    const periods = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      due_date: string;
      planned_amount: number;
      status: string;
      posting_method: string | null;
      transaction_id: string | null;
    }>(
      `SELECT pp.period_id, pp.sequence, to_char(pp.period_month, 'YYYY-MM') AS period_month,
              to_char(pp.due_date, 'YYYY-MM-DD') AS due_date, pp.planned_amount,
              pp.status::text AS status, pp.posting_method::text AS posting_method,
              pp.transaction_id::text AS transaction_id
         FROM plan_periods pp WHERE pp.ledger_id = $1 AND pp.plan_id = $2 ORDER BY pp.sequence`,
      [user.ledgerId, plan.plan_id],
    );
    assert.equal(periods.length, totalPeriods, `分期「${planName}」應具體化 ${totalPeriods} 期`);
    assert.equal(periods.reduce((sum, period) => sum + period.planned_amount, 0), totalAmount, `分期「${planName}」各期金額合計不符`);

    for (const period of periods) {
      const expectedMonthDate = new Date(`${startMonth}-01T00:00:00Z`);
      expectedMonthDate.setUTCMonth(expectedMonthDate.getUTCMonth() + period.sequence - 1);
      const expectedMonth = `${expectedMonthDate.getUTCFullYear()}-${String(expectedMonthDate.getUTCMonth() + 1).padStart(2, "0")}`;
      assert.equal(period.period_month, expectedMonth, `分期「${planName}」第 ${period.sequence} 期月份不符`);

      if (period.sequence <= processedPeriods) {
        assert.equal(period.status, "posted", `分期「${planName}」前 ${processedPeriods} 期應標示已處理`);
        if (backfillTransactions) {
          assert.equal(period.posting_method, "transaction", `補建時第 ${period.sequence} 期應連到交易`);
          assert.ok(period.transaction_id, `補建時第 ${period.sequence} 期缺少交易識別`);
        } else {
          assert.equal(period.posting_method, "carried_over", `不補建時第 ${period.sequence} 期應以接續標記處理`);
          assert.equal(period.transaction_id, null, `不補建時第 ${period.sequence} 期不可連到交易`);
        }
      } else {
        assert.equal(period.status, "pending", `分期「${planName}」第 ${period.sequence} 期應待處理`);
        assert.equal(period.posting_method, null, `待處理的第 ${period.sequence} 期不可有入帳方式`);
        assert.equal(period.transaction_id, null, `待處理的第 ${period.sequence} 期不可連到交易`);
      }
    }

    const expectedBackfills = backfillTransactions ? processedPeriods : 0;
    assert.equal(after.transactions.length, before.transactions.length + expectedBackfills, `補建選擇「${backfillChoice}」新增交易筆數不符`);
    const linkedTransactions = await query<{
      transaction_id: string;
      transaction_date: string;
      kind: string;
      amount: number;
      category_id: string;
      created_via: string;
      sequence: number;
    }>(
      `SELECT t.transaction_id, to_char(t.transaction_date, 'YYYY-MM-DD') AS transaction_date,
              t.kind::text AS kind, t.amount, t.category_id, t.created_via::text AS created_via, pp.sequence
         FROM plan_periods pp JOIN transactions t ON t.ledger_id = pp.ledger_id AND t.transaction_id = pp.transaction_id
        WHERE pp.ledger_id = $1 AND pp.plan_id = $2 ORDER BY pp.sequence`,
      [user.ledgerId, plan.plan_id],
    );
    assert.equal(linkedTransactions.length, expectedBackfills, `補建選擇「${backfillChoice}」的入帳期連結數不符`);
    for (const linked of linkedTransactions) {
      const period = periods.find((item) => item.sequence === linked.sequence);
      assert.ok(period, `第 ${linked.sequence} 期缺少期別資料`);
      assert.deepEqual(
        { transactionDate: linked.transaction_date, kind: linked.kind, amount: linked.amount, categoryId: linked.category_id, createdVia: linked.created_via },
        { transactionDate: period.due_date, kind: "expense", amount: period.planned_amount, categoryId, createdVia: "installment_plan" },
        `補建的分期「${planName}」第 ${linked.sequence} 期支出不符`,
      );
    }

    assert.equal(after.plans.length, before.plans.length + 1, `成功建立分期「${planName}」應新增一筆計畫`);
    this.plans[planName] = { id: plan.plan_id, version: plan.version, kind: "installment" };
    this.periods[planName] = Object.fromEntries(
      periods.map((period) => [period.period_month, {
        id: period.period_id,
        sequence: period.sequence,
        plannedAmount: period.planned_amount,
        status: period.status,
        postingMethod: period.posting_method,
        transactionId: period.transaction_id,
      }]),
    );
  },
);

// T160 `"{名稱}" 已暫停`
// 對 Given 已建立的計畫呼叫 POST /plans/{planId}/status，使用伺服器台北本月為預設生效月；核對 plans 與 plan_status_changes 並更新版本。
Given("{string} 已暫停", async function (this: LedgerWorld, planName: string) {
  const user = await this.user();
  const plan = this.plans[planName];
  assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
  assert.ok(typeof plan.version === "number", `計畫「${planName}」沒有目前版本`);

  const clock = await testEndpoint("GET", "clock");
  assert.equal(clock.status, 200, `讀取測試時鐘失敗（${clock.status}）`);
  const clockBody = (await clock.json()) as { now?: string };
  assert.ok(clockBody.now, "測試時鐘回應缺少 now");
  const monthParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date(clockBody.now));
  const year = monthParts.find((part) => part.type === "year")?.value;
  const month = monthParts.find((part) => part.type === "month")?.value;
  assert.ok(year && month, `無法從測試時鐘解析台北月份「${clockBody.now}」`);
  const effectiveMonth = `${year}-${month}`;

  const [before] = await query<{ status: string; version: number }>(
    `SELECT status::text AS status, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
    [user.ledgerId, plan.id],
  );
  assert.ok(before, `資料庫找不到計畫「${planName}」`);
  assert.equal(before.status, "active", `計畫「${planName}」暫停前應為 active`);
  assert.equal(before.version, plan.version, `計畫「${planName}」的 world 版本與資料庫不一致`);
  const changesBefore = await query<{ change_id: string }>(
    `SELECT change_id FROM plan_status_changes WHERE ledger_id = $1 AND plan_id = $2 AND effective_month = $3::date`,
    [user.ledgerId, plan.id, `${effectiveMonth}-01`],
  );

  const response = await apiRequest("POST", `/plans/${plan.id}/status`, {
    cookie: user.cookie,
    ifMatch: before.version,
    body: { targetStatus: "paused" },
  });
  assert.equal(response.status, 200, `暫停計畫「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);

  const [after] = await query<{ status: string; version: number }>(
    `SELECT status::text AS status, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
    [user.ledgerId, plan.id],
  );
  assert.ok(after, `暫停後找不到計畫「${planName}」`);
  assert.equal(after.status, "paused", `計畫「${planName}」的權威狀態應為 paused`);
  assert.ok(after.version > before.version, `計畫「${planName}」暫停後版本應遞增`);

  const changesAfter = await query<{ change_id: string; status: string; effective_month: string }>(
    `SELECT change_id, status::text AS status, to_char(effective_month, 'YYYY-MM') AS effective_month
       FROM plan_status_changes WHERE ledger_id = $1 AND plan_id = $2 AND effective_month = $3::date`,
    [user.ledgerId, plan.id, `${effectiveMonth}-01`],
  );
  const beforeIds = new Set(changesBefore.map((change) => change.change_id));
  const added = changesAfter.filter((change) => !beforeIds.has(change.change_id));
  assert.equal(added.length, 1, `暫停計畫「${planName}」應新增一筆生效月份為 ${effectiveMonth} 的狀態歷程`);
  assert.deepEqual(
    { status: added[0].status, effectiveMonth: added[0].effective_month },
    { status: "paused", effectiveMonth },
    `計畫「${planName}」的狀態歷程不符`,
  );
  plan.version = after.version;
});

// T179 `"{使用者}" 從 {月份}起暫停 "{名稱}"`
// 指定生效月份暫停計畫；核對狀態歷程、期別與已入帳交易，並回寫最新版本。
When(
  '{string} 從 {int} 年 {int} 月起暫停 {string}',
  async function (this: LedgerWorld, userName: string, year: number, monthNumber: number, planName: string) {
    assert.ok(monthNumber >= 1 && monthNumber <= 12, `月份超出範圍：${monthNumber}`);
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到計畫「${planName}」，請先建立`);
    assert.ok(typeof plan.version === "number", `計畫「${planName}」沒有目前版本`);
    const effectiveMonth = `${year}-${String(monthNumber).padStart(2, "0")}`;
    const [before] = await query<{ status: string; version: number }>(
      `SELECT status::text AS status, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.ok(before, `資料庫找不到計畫「${planName}」`);
    assert.equal(before.status, "active", `計畫「${planName}」暫停前應為 active`);
    assert.equal(before.version, plan.version, `計畫「${planName}」的 world 版本與資料庫不一致`);

    const changesBefore = await query<{ change_id: string }>(
      `SELECT change_id FROM plan_status_changes WHERE ledger_id = $1 AND plan_id = $2 AND effective_month = $3::date`,
      [user.ledgerId, plan.id, `${effectiveMonth}-01`],
    );
    const periodsBefore = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month,
              planned_amount, status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );
    const beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = beforeSnapshot;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/status`, {
      cookie: user.cookie,
      ifMatch: before.version,
      body: { targetStatus: "paused", effectiveMonth },
    });

    const [after] = await query<{ status: string; version: number }>(
      `SELECT status::text AS status, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    const changesAfter = await query<{ change_id: string; status: string; effective_month: string }>(
      `SELECT change_id, status::text AS status, to_char(effective_month, 'YYYY-MM') AS effective_month
         FROM plan_status_changes WHERE ledger_id = $1 AND plan_id = $2 AND effective_month = $3::date`,
      [user.ledgerId, plan.id, `${effectiveMonth}-01`],
    );
    const periodsAfter = await query<{
      period_id: string;
      sequence: number;
      period_month: string;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
    }>(
      `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month,
              planned_amount, status::text AS status, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );

    if (this.lastResponse.status === 200) {
      assert.ok(after, `暫停後找不到計畫「${planName}」`);
      assert.equal(after.status, "paused", `計畫「${planName}」的權威狀態應為 paused`);
      assert.ok(after.version > before.version, `計畫「${planName}」暫停後版本應遞增`);
      const priorIds = new Set(changesBefore.map((change) => change.change_id));
      const added = changesAfter.filter((change) => !priorIds.has(change.change_id));
      assert.equal(added.length, 1, `暫停計畫「${planName}」應新增一筆生效月份為 ${effectiveMonth} 的狀態歷程`);
      assert.deepEqual(
        { status: added[0].status, effectiveMonth: added[0].effective_month },
        { status: "paused", effectiveMonth },
        `計畫「${planName}」的狀態歷程不符`,
      );
      assert.deepEqual(periodsAfter, periodsBefore, `暫停計畫「${planName}」不得改變期別資料`);
      const afterSnapshot = await takeSnapshot(user.ledgerId);
      assert.deepEqual(afterSnapshot.transactions, beforeSnapshot.transactions, `暫停計畫「${planName}」不得改變已入帳交易`);
      plan.version = after.version;
    }
  },
);

// T164 `分期 "{名稱}" 的第 {期別} 期已記下本次`
// POST /plans/{planId}/periods/{sequence}/post；成功時該期 posted 並連到一筆 installment_plan 支出。
Given(
  "分期 {string} 的第 {int} 期已記下本次",
  async function (this: LedgerWorld, planName: string, sequence: number) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期「${planName}」，請先以 Given 建立`);

    const [beforePeriod] = await query<{
      period_id: string;
      status: string;
      planned_amount: number;
      transaction_id: string | null;
    }>(
      `SELECT period_id, status::text AS status, planned_amount, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    assert.ok(beforePeriod, `分期「${planName}」第 ${sequence} 期不存在`);
    assert.notEqual(beforePeriod.status, "posted", `分期「${planName}」第 ${sequence} 期已經入帳`);

    const transactionCountBefore = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    const response = await apiRequest("POST", `/plans/${plan.id}/periods/${sequence}/post`, {
      cookie: user.cookie,
    });
    assert.equal(
      response.status,
      201,
      `記下分期「${planName}」第 ${sequence} 期失敗（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const [afterPeriod] = await query<{
      period_id: string;
      status: string;
      posting_method: string | null;
      transaction_id: string | null;
      planned_amount: number;
    }>(
      `SELECT period_id, status::text AS status, posting_method::text AS posting_method,
              transaction_id, planned_amount
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    assert.ok(afterPeriod, `記下本次後找不到分期「${planName}」第 ${sequence} 期`);
    assert.equal(afterPeriod.period_id, beforePeriod.period_id);
    assert.deepEqual(
      { status: afterPeriod.status, postingMethod: afterPeriod.posting_method },
      { status: "posted", postingMethod: "transaction" },
      `分期「${planName}」第 ${sequence} 期應為 transaction 入帳`,
    );
    assert.ok(afterPeriod.transaction_id, `分期「${planName}」第 ${sequence} 期缺少入帳交易`);

    const [transaction] = await query<{
      transaction_id: string;
      kind: string;
      amount: number;
      created_via: string;
    }>(
      `SELECT transaction_id, kind::text AS kind, amount, created_via::text AS created_via
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, afterPeriod.transaction_id],
    );
    assert.ok(transaction, `分期「${planName}」第 ${sequence} 期連結的支出不存在`);
    assert.deepEqual(
      { transactionId: transaction.transaction_id, kind: transaction.kind, amount: transaction.amount, channel: transaction.created_via },
      {
        transactionId: response.body?.transaction?.transactionId,
        kind: "expense",
        amount: beforePeriod.planned_amount,
        channel: "installment_plan",
      },
      `分期「${planName}」第 ${sequence} 期的入帳支出不符`,
    );
    assert.equal(response.body?.period?.status, "posted", `API 回應未標示分期第 ${sequence} 期已入帳`);
    assert.equal(response.body?.period?.transactionId, afterPeriod.transaction_id);

    const transactionCountAfter = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.equal(
      Number(transactionCountAfter[0]?.count),
      Number(transactionCountBefore[0]?.count) + 1,
      `記下分期「${planName}」第 ${sequence} 期應恰好新增一筆交易`,
    );
  },
);

// T173 `"{使用者}" 對分期 "{名稱}" 的第 {期別} 期按記下本次，實際金額 {金額}`
// 帶 actualAmount 記下分期，核對入帳金額、期別連結與原預計金額不變。
When(
  '{string} 對分期 {string} 的第 {int} 期按記下本次，實際金額 {amount}',
  async function (this: LedgerWorld, userName: string, planName: string, sequence: number, actualAmount: number) {
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期「${planName}」，請先建立`);

    const [beforePeriod] = await query<{
      period_id: string;
      status: string;
      planned_amount: number;
      transaction_id: string | null;
    }>(
      `SELECT period_id, status::text AS status, planned_amount, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    assert.ok(beforePeriod, `分期「${planName}」第 ${sequence} 期不存在`);
    assert.notEqual(beforePeriod.status, "posted", `分期「${planName}」第 ${sequence} 期已經入帳`);

    const [planBefore] = await query<{ total_amount: number }>(
      `SELECT total_amount FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planBefore, `找不到分期「${planName}」的計畫資料`);
    const transactionCountBefore = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);

    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/periods/${sequence}/post`, {
      cookie: user.cookie,
      body: { actualAmount },
    });
    if (this.lastResponse.status !== 201) return;
    assert.equal(
      this.lastResponse.status,
      201,
      `以實際金額記下分期「${planName}」第 ${sequence} 期失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );

    const result = this.lastResponse.body as {
      period?: { periodId?: string; sequence?: number; status?: string; transactionId?: string };
      transaction?: { id?: string; transactionId?: string; amount?: number };
    };
    const transactionId = result.transaction?.id ?? result.transaction?.transactionId;
    assert.ok(transactionId, `分期「${planName}」第 ${sequence} 期成功回應缺少交易識別`);
    const [afterPeriod] = await query<{
      period_id: string;
      status: string;
      planned_amount: number;
      transaction_id: string | null;
      posting_method: string | null;
    }>(
      `SELECT period_id, status::text AS status, planned_amount, transaction_id, posting_method::text AS posting_method
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    assert.deepEqual(
      { periodId: afterPeriod?.period_id, status: afterPeriod?.status, postingMethod: afterPeriod?.posting_method, transactionId: afterPeriod?.transaction_id },
      { periodId: beforePeriod.period_id, status: "posted", postingMethod: "transaction", transactionId },
      `分期「${planName}」第 ${sequence} 期應入帳並連到新交易`,
    );
    assert.equal(result.period?.periodId, beforePeriod.period_id);
    assert.equal(result.period?.sequence, sequence);
    assert.equal(result.period?.status, "posted");

    const [transaction] = await query<{ transaction_id: string; kind: string; amount: number; created_via: string }>(
      `SELECT transaction_id, kind::text AS kind, amount, created_via::text AS created_via
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionId],
    );
    assert.deepEqual(
      transaction,
      { transaction_id: transactionId, kind: "expense", amount: actualAmount, created_via: "installment_plan" },
      `分期「${planName}」第 ${sequence} 期應以實際金額新增入帳支出`,
    );
    assert.equal(result.transaction?.amount, actualAmount, `分期「${planName}」第 ${sequence} 期回應金額應為實際金額`);
    const [planAfter] = await query<{ total_amount: number }>(
      `SELECT total_amount FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.equal(planAfter?.total_amount, planBefore.total_amount, `分期「${planName}」計畫總金額不得改變`);
    const transactionCountAfter = await query<{ count: string }>(
      `SELECT count(*)::text AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.equal(Number(transactionCountAfter[0]?.count), Number(transactionCountBefore[0]?.count) + 1, "成功入帳應恰好新增一筆交易");
  },
);

// T161 `"{名稱}" 已結束`
// 以目前版本將計畫狀態改為 ended，並核對計畫權威狀態與 world 版本。
Given("{string} 已結束", async function (this: LedgerWorld, planName: string) {
  const user = await this.user();
  const plan = this.plans[planName];
  assert.ok(plan, `world.plans 沒有「${planName}」`);

  const [before] = await query<{ status: string; version: number }>(
    `SELECT status::text AS status, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
    [user.ledgerId, plan.id],
  );
  assert.ok(before, `資料庫找不到計畫「${planName}」`);
  assert.equal(before.version, plan.version, `計畫「${planName}」的 world 版本與資料庫不一致`);

  const response = await apiRequest("POST", `/plans/${plan.id}/status`, {
    cookie: user.cookie,
    ifMatch: before.version,
    body: { targetStatus: "ended" },
  });
  assert.equal(response.status, 200, `結束計畫「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);

  const [after] = await query<{ status: string; version: number }>(
    `SELECT status::text AS status, version FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
    [user.ledgerId, plan.id],
  );
  assert.ok(after, `結束後找不到計畫「${planName}」`);
  assert.equal(after.status, "ended", `計畫「${planName}」的權威狀態應為 ended`);
  assert.ok(after.version > before.version, `計畫「${planName}」結束後版本應遞增`);
  plan.version = after.version;
});

// T180 `"{使用者}" 恢復 "{名稱}"`
// 以目前版本嘗試恢復計畫，保存操作前快照，並確認遭拒時計畫與各期均不變。
When(
  "{string} 恢復 {string}",
  async function (this: LedgerWorld, userName: string, planName: string) {
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
    assert.ok(typeof plan.version === "number", `計畫「${planName}」沒有目前版本`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", `/plans/${plan.id}/status`, {
      cookie: user.cookie,
      ifMatch: plan.version,
      body: { targetStatus: "active" },
    });

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(
      after,
      before,
      `恢復計畫「${planName}」遭拒時，計畫與各期等帳本內容應維持不變`,
    );
  },
);

// T181 `"{使用者}" 刪除計畫 "{名稱}"`
// 使用計畫目前版本刪除計畫及各期，確認已入帳交易保留並解除期別連結。
When(
  "{string} 刪除計畫 {string}",
  async function (this: LedgerWorld, userName: string, planName: string) {
    const user = await this.user(userName);
    const plan = this.plans[planName];
    assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
    assert.ok(typeof plan.version === "number", `計畫「${planName}」沒有目前版本`);

    const before = await takeSnapshot(user.ledgerId);
    const planPeriods = before.plan_periods.filter((period) => period.plan_id === plan.id);
    const linkedTransactionIds = planPeriods
      .map((period) => period.transaction_id)
      .filter((transactionId): transactionId is string => typeof transactionId === "string");
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("DELETE", `/plans/${plan.id}`, {
      cookie: user.cookie,
      ifMatch: plan.version,
    });
    assert.equal(
      this.lastResponse.status,
      204,
      `刪除計畫「${planName}」失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );

    const after = await takeSnapshot(user.ledgerId);
    assert.equal(after.plans.length, before.plans.length - 1, `刪除計畫「${planName}」後應移除該計畫`);
    assert.ok(!after.plans.some((row) => row.plan_id === plan.id), `刪除後仍找到計畫「${planName}」`);
    assert.equal(
      after.plan_periods.filter((period) => period.plan_id === plan.id).length,
      0,
      `刪除計畫「${planName}」後不得留下期別`,
    );
    const beforeById = new Map(before.transactions.map((row) => [row.transaction_id, row]));
    for (const transaction of after.transactions) {
      if (typeof transaction.transaction_id !== "string") continue;
      const previous = beforeById.get(transaction.transaction_id);
      if (!previous || !linkedTransactionIds.includes(transaction.transaction_id)) continue;
      assert.deepEqual(
        { ...transaction, created_via: previous.created_via, version: previous.version, updated_at: previous.updated_at },
        previous,
        `刪除計畫「${planName}」不得改變已入帳交易內容`,
      );
      assert.equal(transaction.created_via, "web", "解除計畫連結後，入帳支出應成為一般交易");
      assert.ok(Number(transaction.version) > Number(previous.version), "轉為一般交易後版本應遞增");
    }
    assert.equal(after.transactions.length, before.transactions.length, `刪除計畫「${planName}」不得刪除已入帳交易`);
    for (const transactionId of linkedTransactionIds) {
      assert.ok(
        after.transactions.some((transaction) => transaction.transaction_id === transactionId),
        `刪除計畫「${planName}」後應保留已入帳交易 ${transactionId}`,
      );
    }
  },
);

// T162 `固定支出 "{名稱}" 的 {月份}那一期已記下本次`
// 以該期預計金額呼叫記下本次，核對期別與 fixed_plan 交易的權威狀態，並保存期／交易識別。
Given(
  "固定支出 {string} 的 {month}那一期已記下本次",
  async function (this: LedgerWorld, planName: string, month: string) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出計畫「${planName}」，請先以 Given 建立`);
    const [period] = await query<{
      period_id: string;
      sequence: number;
      planned_amount: number;
      status: string;
      transaction_id: string | null;
      due_date: string;
    }>(
      `SELECT period_id, sequence, planned_amount, status::text AS status, transaction_id,
              to_char(due_date, 'YYYY-MM-DD') AS due_date
         FROM plan_periods
        WHERE ledger_id = $1 AND plan_id = $2 AND period_month = $3::date`,
      [user.ledgerId, plan.id, `${month}-01`],
    );
    assert.ok(period, `固定支出「${planName}」找不到 ${month} 的期`);
    assert.equal(period.status, "pending", `固定支出「${planName}」${month} 期應為待處理`);
    assert.equal(period.transaction_id, null, `固定支出「${planName}」${month} 期不應已連到交易`);

    const response = await apiRequest("POST", `/plans/${plan.id}/periods/${period.sequence}/post`, {
      cookie: user.cookie,
    });
    assert.equal(response.status, 201, `記下固定支出「${planName}」${month} 期失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const result = response.body as {
      period?: { periodId?: string; sequence?: number; status?: string; transactionId?: string };
      plan?: { planId?: string; version?: number };
      transaction?: { transactionId?: string; amount?: number };
    };
    assert.equal(result.period?.periodId, period.period_id, `回應期別識別與固定支出「${planName}」${month} 期不符`);
    assert.equal(result.period?.sequence, period.sequence, `回應期別序號與固定支出「${planName}」${month} 期不符`);
    assert.equal(result.period?.status, "posted", `固定支出「${planName}」${month} 期回應狀態應為 posted`);
    const transactionId = result.transaction?.transactionId;
    assert.ok(transactionId, `固定支出「${planName}」${month} 期回應缺少交易識別`);

    const [periodAfter] = await query<{
      status: string;
      posting_method: string | null;
      transaction_id: string | null;
    }>(
      `SELECT status::text AS status, posting_method::text AS posting_method, transaction_id
         FROM plan_periods WHERE ledger_id = $1 AND period_id = $2`,
      [user.ledgerId, period.period_id],
    );
    assert.deepEqual(
      periodAfter,
      { status: "posted", posting_method: "transaction", transaction_id: transactionId },
      `固定支出「${planName}」${month} 期的權威狀態未正確入帳`,
    );

    const [transaction] = await query<{
      transaction_id: string;
      title: string;
      kind: string;
      amount: number;
      transaction_date: string;
      created_via: string;
    }>(
      `SELECT transaction_id, title, kind::text AS kind, amount,
              to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, created_via::text AS created_via
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionId],
    );
    assert.ok(transaction, `固定支出「${planName}」${month} 期沒有建立交易`);
    assert.deepEqual(
      transaction,
      {
        transaction_id: transactionId,
        title: planName,
        kind: "expense",
        amount: period.planned_amount,
        transaction_date: period.due_date,
        created_via: "fixed_plan",
      },
      `固定支出「${planName}」${month} 期建立的交易資料不符`,
    );
    assert.equal(result.transaction?.amount, period.planned_amount, `固定支出「${planName}」${month} 期實際金額應等於預計金額`);

    this.transactions[`${planName} ${month}`] = { id: transactionId, version: 1, periodId: period.period_id };
    this.transactions[planName] = { id: transactionId, version: 1, periodId: period.period_id, month };
    this.periods[planName] ??= {};
    this.periods[planName][month] = {
      id: period.period_id,
      sequence: period.sequence,
      transactionId,
      status: "posted",
    };
    if (typeof result.plan?.version === "number") plan.version = result.plan.version;
  },
);

// T163 `固定支出 "{名稱}" 的 {第一個月份}與 {第二個月份}都已記下本次`
// 依序對兩個固定支出期呼叫記下本次；兩期各自寫入 posted 期與 fixed_plan 支出。
Given(
  '固定支出 {string} 的 {month}與 {int} 月都已記下本次',
  async function (this: LedgerWorld, planName: string, firstMonth: string, secondMonthNumber: number) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出計畫「${planName}」，請先以 Given 建立`);

    const firstParts = /^(\d{4})-(\d{2})$/.exec(firstMonth);
    assert.ok(firstParts, `第一個月份格式不正確：${firstMonth}`);
    const year = Number(firstParts[1]);
    assert.ok(secondMonthNumber >= 1 && secondMonthNumber <= 12, `第二個月份超出範圍：${secondMonthNumber}`);
    const months = [firstMonth, `${year}-${String(secondMonthNumber).padStart(2, "0")}`];
    assert.notEqual(months[0], months[1], "兩個固定支出月份必須不同");

    const [planRow] = await query<{ kind: string; start_month: string; planned_amount: number }>(
      `SELECT kind::text AS kind, to_char(start_month, 'YYYY-MM') AS start_month, planned_amount
         FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planRow, `資料庫找不到固定支出「${planName}」`);
    assert.equal(planRow.kind, "fixed", `「${planName}」不是固定支出計畫`);
    assert.ok(planRow.planned_amount > 0, `固定支出「${planName}」缺少預計金額`);
    const startParts = /^(\d{4})-(\d{2})$/.exec(planRow.start_month);
    assert.ok(startParts, `固定支出「${planName}」的開始月份格式不正確：${planRow.start_month}`);
    const startIndex = Number(startParts[1]) * 12 + Number(startParts[2]) - 1;

    for (const month of months) {
      const monthParts = /^(\d{4})-(\d{2})$/.exec(month);
      assert.ok(monthParts, `月份格式不正確：${month}`);
      const sequence = Number(monthParts[1]) * 12 + Number(monthParts[2]) - 1 - startIndex + 1;
      assert.ok(sequence > 0, `月份 ${month} 不在固定支出「${planName}」開始月份 ${planRow.start_month} 之後`);

      const [alreadyExists] = await query<{ period_id: string }>(
        `SELECT period_id FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
        [user.ledgerId, plan.id, sequence],
      );
      // 固定支出建立時會預先具體化近期期別，已存在的待處理期可直接入帳。
      if (alreadyExists) {
        const [existingPeriod] = await query<{ status: string; transaction_id: string | null }>(
          `SELECT status::text AS status, transaction_id FROM plan_periods WHERE ledger_id = $1 AND period_id = $2`,
          [user.ledgerId, alreadyExists.period_id],
        );
        assert.deepEqual(existingPeriod, { status: "pending", transaction_id: null }, `固定支出「${planName}」${month} 已存在的期應為待處理`);
      }

      const response = await apiRequest("POST", `/plans/${plan.id}/periods/${sequence}/post`, {
        cookie: user.cookie,
      });
      assert.equal(
        response.status,
        201,
        `記下固定支出「${planName}」${month} 期失敗（${response.status}）：${JSON.stringify(response.body)}`,
      );
      const result = response.body as {
        period?: { periodId?: string; sequence?: number; status?: string; transactionId?: string };
        plan?: { version?: number };
        transaction?: { transactionId?: string; amount?: number };
      };
      assert.equal(result.period?.sequence, sequence, `回應期別序號與固定支出「${planName}」${month} 期不符`);
      assert.equal(result.period?.status, "posted", `固定支出「${planName}」${month} 期回應狀態應為 posted`);
      assert.ok(result.period?.periodId, `固定支出「${planName}」${month} 期回應缺少 periodId`);
      const transactionId = result.transaction?.transactionId;
      assert.ok(transactionId, `固定支出「${planName}」${month} 期回應缺少交易識別`);

      const [period] = await query<{
        period_id: string;
        status: string;
        posting_method: string | null;
        transaction_id: string | null;
        planned_amount: number;
        period_month: string;
      }>(
        `SELECT period_id, status::text AS status, posting_method::text AS posting_method,
                transaction_id, planned_amount, to_char(period_month, 'YYYY-MM') AS period_month
           FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
        [user.ledgerId, plan.id, sequence],
      );
      assert.ok(period, `固定支出「${planName}」${month} 期未寫入資料庫`);
      assert.deepEqual(
        { id: period.period_id, month: period.period_month, status: period.status, method: period.posting_method, transactionId: period.transaction_id },
        { id: result.period.periodId, month, status: "posted", method: "transaction", transactionId },
        `固定支出「${planName}」${month} 期的權威狀態不符`,
      );

      const [transaction] = await query<{ transaction_id: string; title: string; kind: string; amount: number; created_via: string }>(
        `SELECT transaction_id, title, kind::text AS kind, amount, created_via::text AS created_via
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.ok(transaction, `固定支出「${planName}」${month} 期缺少入帳支出`);
      assert.deepEqual(
        transaction,
        { transaction_id: transactionId, title: planName, kind: "expense", amount: planRow.planned_amount, created_via: "fixed_plan" },
        `固定支出「${planName}」${month} 期的入帳支出不符`,
      );
      assert.equal(result.transaction?.amount, planRow.planned_amount, `固定支出「${planName}」${month} 期實際金額應等於預計金額`);

      const transactionRef = { id: transactionId, version: 1, periodId: period.period_id, month };
      this.transactions[`${planName} ${month}`] = transactionRef;
      this.transactions[planName] = transactionRef;
      this.periods[planName] ??= {};
      this.periods[planName][month] = {
        id: period.period_id,
        sequence,
        transactionId,
        status: "posted",
      };
      if (typeof result.plan?.version === "number") plan.version = result.plan.version;
    }
  },
);

// T165 `"{使用者}" 預覽每月 {日} 日、從 {月份}開始的固定支出日期`
// 呼叫純計算 schedule preview endpoint，固定預覽 4 次，將回應寫入 world.lastResponse。
When(
  "{string} 預覽每月 {int} 日、從 {month}開始的固定支出日期",
  async function (this: LedgerWorld, userName: string, dayOfMonth: number, startMonth: string) {
    const user = await this.user(userName);
    const query = new URLSearchParams({
      dayOfMonth: String(dayOfMonth),
      startMonth,
      count: "4",
    });
    this.lastResponse = await apiRequest("GET", `/plans/schedule-preview?${query.toString()}`, {
      cookie: user.cookie,
    });
  },
);

// T166 `"{使用者}" 建立固定支出 "{名稱}"：預計金額 {金額}、分類 "{分類}"、付款來源 "{付款來源}"、每月 {日} 日、從 {月份}開始、啟用`
// POST /plans/fixed；成功建立 active 計畫、不建立交易；遭拒時計畫與交易均不變。
When(
  "{string} 建立固定支出 {string}：預計金額 {amount}、分類 {string}、付款來源 {string}、每月 {int} 日、從 {month}開始、啟用",
  async function (
    this: LedgerWorld,
    userName: string,
    planName: string,
    plannedAmount: number,
    categoryName: string,
    paymentSourceName: string,
    dayOfMonth: number,
    startMonth: string,
  ) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, paymentSourceName);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;

    this.lastResponse = await apiRequest("POST", "/plans/fixed", {
      cookie: user.cookie,
      body: {
        name: planName,
        plannedAmount,
        categoryId,
        paymentSourceId,
        dayOfMonth,
        startMonth,
        active: true,
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(after.transactions, before.transactions, "建立固定支出計畫不得新增收支交易");

    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.equal(this.lastResponse.status, 201, `建立固定支出「${planName}」應回 201`);
      const created = this.lastResponse.body as {
        planId?: string;
        kind?: string;
        name?: string;
        status?: string;
        plannedAmount?: number;
        dayOfMonth?: number;
        startMonth?: string;
        category?: { categoryId?: string };
        paymentSource?: { paymentSourceId?: string };
        version?: number;
      };
      assert.ok(created.planId, `建立固定支出「${planName}」回應缺少 planId`);
      assert.deepEqual(
        {
          kind: created.kind,
          name: created.name,
          status: created.status,
          plannedAmount: created.plannedAmount,
          dayOfMonth: created.dayOfMonth,
          startMonth: created.startMonth,
          categoryId: created.category?.categoryId,
          paymentSourceId: created.paymentSource?.paymentSourceId,
        },
        {
          kind: "fixed",
          name: planName,
          status: "active",
          plannedAmount,
          dayOfMonth,
          startMonth,
          categoryId,
          paymentSourceId,
        },
        `建立固定支出「${planName}」回應內容不符`,
      );

      const [stored] = await query<{
        plan_id: string;
        kind: string;
        name: string;
        status: string;
        planned_amount: number;
        day_of_month: number;
        start_month: string;
        category_id: string;
        payment_source_id: string;
        version: number;
      }>(
        `SELECT plan_id, kind::text AS kind, name, status::text AS status, planned_amount, days_of_month[1] AS day_of_month,
                to_char(start_month, 'YYYY-MM') AS start_month, category_id, payment_source_id, version
           FROM plans WHERE ledger_id = $1 AND plan_id = $2`,
        [user.ledgerId, created.planId],
      );
      assert.ok(stored, `資料庫找不到新建的固定支出「${planName}」`);
      assert.deepEqual(
        {
          planId: stored.plan_id,
          kind: stored.kind,
          name: stored.name,
          status: stored.status,
          plannedAmount: stored.planned_amount,
          dayOfMonth: stored.day_of_month,
          startMonth: stored.start_month,
          categoryId: stored.category_id,
          paymentSourceId: stored.payment_source_id,
        },
        {
          planId: created.planId,
          kind: "fixed",
          name: planName,
          status: "active",
          plannedAmount,
          dayOfMonth,
          startMonth,
          categoryId,
          paymentSourceId,
        },
        `固定支出「${planName}」的權威狀態不符`,
      );
      assert.equal(after.plans.length, before.plans.length + 1, "成功建立固定支出應新增一筆計畫");
      this.plans[planName] = { id: created.planId, version: stored.version, kind: "fixed" };

      const periods = await query<{
        period_id: string;
        sequence: number;
        period_month: string;
        planned_amount: number;
        status: string;
      }>(
        `SELECT period_id, sequence, to_char(period_month, 'YYYY-MM') AS period_month, planned_amount, status::text AS status
           FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
        [user.ledgerId, created.planId],
      );
      this.periods[planName] = Object.fromEntries(
        periods.map((period) => [period.period_month, {
          id: period.period_id,
          sequence: period.sequence,
          plannedAmount: period.planned_amount,
          status: period.status,
        }]),
      );
    } else {
      assert.deepEqual(after.plans, before.plans, `建立固定支出「${planName}」遭拒後不得新增或修改計畫`);
    }
  },
);

// T183 `"{使用者}" 查看固定與分期`
// 讀取固定與分期看板，並將 GET /plans 回應保存供 Then 句型核對。
When(
  "{string} 查看固定與分期",
  async function (this: LedgerWorld, userName: string) {
    const user = await this.user(userName);
    this.lastResponse = await apiRequest("GET", "/plans", {
      cookie: user.cookie,
    });
  },
);

// T185 `預覽附帶說明 "{說明}"`
// 確認固定支出日期預覽回傳契約中的說明文字。
Then("預覽附帶說明 {string}", async function (this: LedgerWorld, explanation: string) {
  assert.ok(this.lastResponse, "尚未送出固定支出日期預覽（world.lastResponse 為空）");
  const body = this.lastResponse.body as { note?: unknown };
  assert.equal(body.note, explanation, "固定支出日期預覽的說明文字不符");
});

// T184 `預覽的日期依序為：`
// 比對 schedule preview 回應中的 dueDate 序列與 DataTable 日期順序。
Then(
  "預覽的日期依序為：",
  async function (this: LedgerWorld, table: DataTable) {
    const response = this.lastResponse?.body as { dates?: Array<{ dueDate?: string }> } | undefined;
    assert.ok(response, "尚未取得固定支出日期預覽回應");
    assert.ok(Array.isArray(response.dates), "固定支出日期預覽回應缺少 dates 陣列");

    const expectedDates = table.hashes().map((row) => {
      const date = row["日期"]?.trim();
      assert.ok(date, "預覽日期 DataTable 的「日期」不可空白");
      return date;
    });
    const actualDates = response.dates.map((date) => date.dueDate);
    assert.deepEqual(actualDates, expectedDates, "預覽日期應依序與 DataTable 完全相同");
  },
);

// T186固定支出月份期別的日期、預計金額與狀態再讀確認。
Then(
  '固定支出 {string} 的 {month}那一期日期為 {date}、預計金額 {amount}、狀態 {string}',
  async function (this: LedgerWorld, planName: string, month: string, dueDate: string, plannedAmount: number, statusText: string) {
    const statusByText: Record<string, string> = { 待處理: "pending", 已入帳: "posted", 略過: "skipped" };
    const expectedStatus = statusByText[statusText];
    assert.ok(expectedStatus, `狀態必須是「待處理」「已入帳」或「略過」：${statusText}`);
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到固定支出「${planName}」，請先以 Given 建立`);
    const sequence = await fixedPlanSequenceForMonth(user.ledgerId, plan.id, month);
    const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie, query: { throughMonth: month } });
    assert.equal(response.status, 200, `查看固定支出「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const periods = (response.body as { periods?: Array<{ sequence: number; periodMonth: string; dueDate: string; plannedAmount: number; status: string }> }).periods;
    assert.ok(Array.isArray(periods), `GET /plans/${plan.id} 回應缺少 periods`);
    const actual = periods.find((period) => period.sequence === sequence);
    assert.ok(actual, `GET /plans/${plan.id} 找不到「${planName}」${month} 那一期（第 ${sequence} 期）`);
    assert.deepEqual(
      { periodMonth: actual.periodMonth, dueDate: actual.dueDate, plannedAmount: actual.plannedAmount, status: actual.status },
      { periodMonth: month, dueDate, plannedAmount, status: expectedStatus },
      `GET /plans/${plan.id} 中固定支出「${planName}」${month} 那一期內容不符`,
    );
    const [stored] = await query<{ due_date: string; planned_amount: number; status: string }>(
      `SELECT to_char(due_date, 'YYYY-MM-DD') AS due_date, planned_amount, status::text AS status
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    if (stored) {
      assert.deepEqual(
        { dueDate: stored.due_date, plannedAmount: stored.planned_amount, status: stored.status },
        { dueDate, plannedAmount, status: expectedStatus },
        `plan_periods 中固定支出「${planName}」${month} 那一期內容不符`,
      );
      return;
    }
    assert.equal(expectedStatus, "pending", `固定支出「${planName}」${month} 那一期尚未具體化，只能是待處理`);
    const [planRow] = await query<{ day_of_month: number; planned_amount: number }>(
      `SELECT days_of_month[1] AS day_of_month, planned_amount FROM plans WHERE ledger_id = $1 AND plan_id = $2 AND kind = 'fixed'`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planRow, `資料庫找不到固定支出「${planName}」`);
    const [year, monthNumber] = month.split("-").map(Number);
    const day = Math.min(planRow.day_of_month, new Date(Date.UTC(year, monthNumber, 0)).getUTCDate());
    assert.equal(dueDate, `${month}-${String(day).padStart(2, "0")}`, `固定支出「${planName}」${month} 未具體化期日期應符合每月 ${planRow.day_of_month} 日規則`);
    assert.equal(plannedAmount, planRow.planned_amount, `固定支出「${planName}」${month} 未具體化期金額應等於計畫預計金額`);
  },
);

// T192 `分期 "{名稱}" 的各期金額依序為 {金額清單}`
// 逐序核對 GET /plans/{planId} 與 plan_periods，已入帳期採交易實際金額，並確認總額。
Then(
  /^分期 "([^"]+)" 的各期金額依序為 (.+)$/,
  async function (this: LedgerWorld, planName: string, amountsText: string) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期「${planName}」，請先以 Given 建立`);
    assert.equal(plan.kind, "installment", `「${planName}」必須是分期計畫`);
    const expected = amountsText.split(/[、，]/).map(parseAmount);
    assert.ok(expected.length > 0, `分期「${planName}」金額清單不可空白`);

    const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `查看分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const apiPeriods = (response.body as {
      periods?: Array<{ sequence: number; plannedAmount: number; status: string; transactionAmount?: number | null }>;
    }).periods;
    assert.ok(Array.isArray(apiPeriods), `GET /plans/${plan.id} 回應缺少 periods`);
    const apiAmounts = [...apiPeriods]
      .sort((left, right) => left.sequence - right.sequence)
      .map((period) => period.status === "posted" ? period.transactionAmount : period.plannedAmount);
    assert.deepEqual(apiAmounts, expected, `GET /plans/${plan.id} 中分期「${planName}」各期金額順序不符`);

    const stored = await query<{
      sequence: number;
      planned_amount: number;
      status: string;
      transaction_amount: number | null;
      total_amount: number;
    }>(
      `SELECT pp.sequence, pp.planned_amount, pp.status::text AS status,
              t.amount AS transaction_amount, p.total_amount
         FROM plan_periods pp
         JOIN plans p ON p.ledger_id = pp.ledger_id AND p.plan_id = pp.plan_id
         LEFT JOIN transactions t ON t.ledger_id = pp.ledger_id AND t.transaction_id = pp.transaction_id
        WHERE pp.ledger_id = $1 AND pp.plan_id = $2
        ORDER BY pp.sequence`,
      [user.ledgerId, plan.id],
    );
    assert.equal(stored.length, expected.length, `plan_periods 中分期「${planName}」期數不符`);
    const storedAmounts = stored.map((period) => period.status === "posted" ? period.transaction_amount : period.planned_amount);
    assert.deepEqual(storedAmounts, expected, `plan_periods 中分期「${planName}」各期金額順序不符`);
    assert.equal(storedAmounts.reduce((sum, amount) => sum + (amount ?? 0), 0), stored[0]?.total_amount,
      `plan_periods 中分期「${planName}」各期金額合計與 plans.total_amount 不符`);
  },
);

// T193 `分期 "{名稱}" 的第 {期別} 期為 "{狀態}"，金額 {金額}`
// 以 GET /plans/{planId} 再讀期別，並核對 plan_periods 與已入帳交易的實際金額。
Then(
  /^分期 "([^"]+)" 的第 (\d+) 期為 "([^"]+)"，金額 (.+)$/,
  async function (this: LedgerWorld, planName: string, sequenceText: string, statusText: string, amountText: string) {
    const sequence = Number(sequenceText);
    assert.ok(Number.isSafeInteger(sequence) && sequence > 0, `分期期別必須是正整數：${sequenceText}`);
    const statusByText: Record<string, string> = { 待處理: "pending", 已入帳: "posted", 略過: "skipped" };
    const expectedStatus = statusByText[statusText];
    assert.ok(expectedStatus, `分期狀態必須是「待處理」「已入帳」或「略過」：${statusText}`);
    const expectedAmount = parseAmount(amountText);
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期「${planName}」，請先以 Given 建立`);
    assert.equal(plan.kind, "installment", `「${planName}」必須是分期計畫`);

    const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `查看分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const periods = (response.body as {
      periods?: Array<{ sequence: number; plannedAmount: number; status: string; transactionAmount?: number | null }>;
    }).periods;
    assert.ok(Array.isArray(periods), `GET /plans/${plan.id} 回應缺少 periods`);
    const actual = periods.find((period) => period.sequence === sequence);
    assert.ok(actual, `GET /plans/${plan.id} 找不到分期「${planName}」第 ${sequence} 期`);
    assert.deepEqual(
      { status: actual.status, amount: actual.status === "posted" ? actual.transactionAmount : actual.plannedAmount },
      { status: expectedStatus, amount: expectedAmount },
      `GET /plans/${plan.id} 中分期「${planName}」第 ${sequence} 期的狀態或金額不符`,
    );

    const [stored] = await query<{
      status: string;
      planned_amount: number;
      transaction_amount: number | null;
    }>(
      `SELECT pp.status::text AS status, pp.planned_amount, t.amount AS transaction_amount
         FROM plan_periods pp
         LEFT JOIN transactions t ON t.ledger_id = pp.ledger_id AND t.transaction_id = pp.transaction_id
        WHERE pp.ledger_id = $1 AND pp.plan_id = $2 AND pp.sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    assert.ok(stored, `plan_periods 找不到分期「${planName}」第 ${sequence} 期`);
    assert.deepEqual(
      { status: stored.status, amount: stored.status === "posted" ? stored.transaction_amount : stored.planned_amount },
      { status: expectedStatus, amount: expectedAmount },
      `plan_periods 或 transactions 中分期「${planName}」第 ${sequence} 期的權威狀態或金額不符`,
    );
  },
);

// T188 `帳上名為 "{項目}" 的支出金額依序為 {金額清單}`
// 依記帳日期核對該項目未刪除支出的權威資料，並以 GET /records?q= 頁面結果複核。
Then(
  /^帳上名為 "([^"]+)" 的支出金額依序為 (.+)$/,
  async function (this: LedgerWorld, title: string, amountsText: string) {
    const user = await this.user();
    const expected = amountsText.split(/[、，]/).map(parseAmount);
    const stored = await query<{ amount: number; transaction_date: string }>(
      `SELECT amount, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date FROM transactions
        WHERE ledger_id = $1 AND title = $2 AND kind = 'expense'
        ORDER BY transaction_date, transaction_id`,
      [user.ledgerId, title],
    );
    assert.deepEqual(stored.map((transaction) => transaction.amount), expected,
      `transactions 中項目「${title}」的支出金額依記帳日期排序後不符`);

    const listed: Array<{ date: string; amount: number }> = [];
    const months = [...new Set(stored.map((transaction) => transaction.transaction_date.slice(0, 7)))];
    for (const month of months) {
      const response = await apiRequest("GET", "/records", { cookie: user.cookie, query: { q: title, month, limit: 100 } });
      assert.equal(response.status, 200, `搜尋支出紀錄「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
      const items: Array<{
        recordType: string;
        transaction?: { title?: string; amount?: number; transactionDate?: string } | null;
      }> = response.body.items ?? [];
      for (const item of items) {
        if (item.recordType === "expense" && item.transaction?.title === title) {
          assert.equal(typeof item.transaction.transactionDate, "string", `GET /records 的「${title}」支出缺少記帳日期`);
          assert.equal(typeof item.transaction.amount, "number", `GET /records 的「${title}」支出缺少金額`);
          listed.push({ date: item.transaction.transactionDate!, amount: item.transaction.amount! });
        }
      }
    }
    listed.sort((left, right) => left.date.localeCompare(right.date));
    assert.deepEqual(listed.map((transaction) => transaction.amount), expected,
      `GET /records?q=${title} 中支出金額依記帳日期排序後不符`);
  },
);

// T191 `分期 "{名稱}" 的進度如下：`
// 比對 GET /plans/{planId} 的 progress，並依 plan_periods 重算已處理期數與未處理金額。
Then(
  '分期 {string} 的進度如下：',
  async function (this: LedgerWorld, planName: string, table: DataTable) {
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期「${planName}」，請先以 Given 建立`);
    assert.equal(plan.kind, "installment", `「${planName}」必須是分期計畫`);

    const expected: Record<string, number> = {};
    const fieldByLabel: Record<string, string> = {
      已處理期數: "processedPeriods",
      剩餘期數: "remainingPeriods",
      預計剩餘金額: "expectedRemainingAmount",
    };
    for (const row of table.hashes()) {
      const label = row["項目"]?.trim();
      const field = label ? fieldByLabel[label] : undefined;
      assert.ok(field, `分期進度 DataTable 的項目必須是「已處理期數」「剩餘期數」或「預計剩餘金額」：${label}`);
      const valueText = row["值"]?.trim();
      assert.ok(valueText && /^\d[\d,]*$/.test(valueText), `分期進度 DataTable 的值必須是非負整數：${valueText}`);
      assert.equal(expected[field], undefined, `分期進度 DataTable 不可重複項目「${label}」`);
      expected[field] = parseAmount(valueText);
    }
    assert.ok(Object.keys(expected).length > 0, "分期進度 DataTable 不可空白");

    const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `查看分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const actualProgress = (response.body as {
      progress?: { processedPeriods?: number; remainingPeriods?: number; expectedRemainingAmount?: number };
    }).progress;
    assert.ok(actualProgress, `GET /plans/${plan.id} 回應缺少 progress`);
    const actualSelected = Object.fromEntries(Object.keys(expected).map((field) => [field, actualProgress[field as keyof typeof actualProgress]]));
    assert.deepEqual(
      actualSelected,
      expected,
      `GET /plans/${plan.id} 中分期「${planName}」的進度不符`,
    );

    const [planRow] = await query<{ total_periods: number }>(
      `SELECT total_periods FROM plans WHERE ledger_id = $1 AND plan_id = $2 AND kind = 'installment'`,
      [user.ledgerId, plan.id],
    );
    assert.ok(planRow, `資料庫找不到分期「${planName}」的權威計畫`);
    const periods = await query<{ status: string; planned_amount: number }>(
      `SELECT status::text AS status, planned_amount
         FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 ORDER BY sequence`,
      [user.ledgerId, plan.id],
    );
    assert.equal(periods.length, planRow.total_periods, `plan_periods 中分期「${planName}」的期數與計畫總期數不符`);
    const processedPeriods = periods.filter((period) => period.status === "posted").length;
    const authoritative = {
      processedPeriods,
      remainingPeriods: periods.length - processedPeriods,
      expectedRemainingAmount: periods
        .filter((period) => period.status !== "posted")
        .reduce((sum, period) => sum + period.planned_amount, 0),
    };
    const authoritativeSelected = Object.fromEntries(Object.keys(expected).map((field) => [field, authoritative[field as keyof typeof authoritative]]));
    assert.deepEqual(authoritativeSelected, expected, `plan_periods 重算的分期「${planName}」進度不符`);
  },
);

// T194 `分期 "{名稱}" 的第 {期別} 期預計金額為 {金額}`
// 再讀指定期的 plannedAmount，並以 plan_periods 權威欄位確認（含尾期吸收差額後的金額）。
Then(
  /^分期 "([^"]+)" 的第 (\d+) 期預計金額為 (.+)$/,
  async function (this: LedgerWorld, planName: string, sequenceText: string, amountText: string) {
    const sequence = Number(sequenceText);
    assert.ok(Number.isSafeInteger(sequence) && sequence > 0, `分期期別必須是正整數：${sequenceText}`);
    const expectedAmount = parseAmount(amountText);
    const user = await this.user();
    const plan = this.plans[planName];
    assert.ok(plan, `找不到分期「${planName}」，請先以 Given 建立`);
    assert.equal(plan.kind, "installment", `「${planName}」必須是分期計畫`);

    const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `查看分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const periods = (response.body as {
      periods?: Array<{ sequence: number; plannedAmount: number }>;
    }).periods;
    assert.ok(Array.isArray(periods), `GET /plans/${plan.id} 回應缺少 periods`);
    const actual = periods.find((period) => period.sequence === sequence);
    assert.ok(actual, `GET /plans/${plan.id} 找不到分期「${planName}」第 ${sequence} 期`);
    assert.equal(actual.plannedAmount, expectedAmount,
      `GET /plans/${plan.id} 中分期「${planName}」第 ${sequence} 期預計金額不符`);

    const [stored] = await query<{ planned_amount: number }>(
      `SELECT planned_amount FROM plan_periods
        WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.id, sequence],
    );
    assert.ok(stored, `plan_periods 找不到分期「${planName}」第 ${sequence} 期`);
    assert.equal(stored.planned_amount, expectedAmount,
      `plan_periods 中分期「${planName}」第 ${sequence} 期預計金額不符`);
  },
);

// 2026-11-05 建立計畫的來源事件句型。
async function sendFixedPlanEvent(world: LedgerWorld, userName: string, eventKey: string, name: string, amount: number) {
  const user = await world.user(userName);
  const categoryId = await ensureCategory(user.ledgerId, "娛樂", "expense");
  const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
  return apiRequest("POST", "/plans/fixed", { cookie: user.cookie, idempotencyKey: eventKey, body: { name, plannedAmount: amount, categoryId, paymentSourceId, paymentMethod: "credit_card", dayOfMonth: 15, startMonth: "2026-11", active: true } });
}
async function sendInstallmentEvent(world: LedgerWorld, userName: string, eventKey: string, name: string, totalAmount: number, totalPeriods: number, processedPeriods: number) {
  const user = await world.user(userName);
  const categoryId = await ensureCategory(user.ledgerId, "3C", "expense");
  const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
  return apiRequest("POST", "/plans/installments", { cookie: user.cookie, idempotencyKey: eventKey, body: { name, totalAmount, totalPeriods, categoryId, paymentSourceId, paymentMethod: "credit_card", dayOfMonth: 15, startMonth: "2026-07", carryOver: { processedPeriods, backfillTransactions: true } } });
}
function rememberPlanEvent(world: LedgerWorld, eventKey: string, response: { status: number; body: unknown }) {
  assert.equal(response.status, 201, `來源事件「${eventKey}」首次應成功：${JSON.stringify(response.body)}`);
  world.sourceEventResponses[eventKey] = { status: response.status, body: response.body };
}
Given("其他入口已代 {string} 以來源事件 {string} 新增固定支出 {string} 每期 {amount}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, amount: number) {
  rememberPlanEvent(this, eventKey, await sendFixedPlanEvent(this, userName, eventKey, name, amount));
});
When("其他入口代 {string} 以來源事件 {string} 新增固定支出 {string} 每期 {amount}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, amount: number) {
  this.lastResponse = await sendFixedPlanEvent(this, userName, eventKey, name, amount);
});
Given("其他入口已代 {string} 以來源事件 {string} 新增分期 {string} 總金額 {amount}、{int} 期，已付 {int} 期並補建", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, total: number, periods: number, processed: number) {
  rememberPlanEvent(this, eventKey, await sendInstallmentEvent(this, userName, eventKey, name, total, periods, processed));
});
When("其他入口代 {string} 以來源事件 {string} 新增分期 {string} 總金額 {amount}、{int} 期，已付 {int} 期並補建", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, total: number, periods: number, processed: number) {
  this.lastResponse = await sendInstallmentEvent(this, userName, eventKey, name, total, periods, processed);
});
// 004 T001、T002 記下本次的來源事件句型：不帶本體，實際金額 = 預計金額、記帳日期 = 期日期。
async function sendPostPeriodEvent(world: LedgerWorld, userName: string, eventKey: string, planName: string, month: string) {
  const user = await world.user(userName);
  const plan = world.plans[planName];
  assert.ok(plan, `找不到固定支出計畫「${planName}」，請先建立`);
  const sequence = await fixedPlanSequenceForMonth(user.ledgerId, plan.id, month);
  return apiRequest("POST", `/plans/${plan.id}/periods/${sequence}/post`, { cookie: user.cookie, idempotencyKey: eventKey });
}
Given("其他入口已代 {string} 以來源事件 {string} 對固定支出 {string} 的 {month}那一期記下本次", async function (this: LedgerWorld, userName: string, eventKey: string, planName: string, month: string) {
  const response = await sendPostPeriodEvent(this, userName, eventKey, planName, month);
  rememberPlanEvent(this, eventKey, response);
  const user = await this.user(userName);
  const [receipt] = await query<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM source_event_receipts WHERE ledger_id = $1::uuid AND channel = 'web' AND event_key = $2",
    [user.ledgerId, eventKey],
  );
  assert.equal(receipt?.count, 1, `來源事件「${eventKey}」應留下一列 source_event_receipts`);
});
When("其他入口代 {string} 以來源事件 {string} 對固定支出 {string} 的 {month}那一期記下本次", async function (this: LedgerWorld, userName: string, eventKey: string, planName: string, month: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await sendPostPeriodEvent(this, userName, eventKey, planName, month);
});
Then("帳上共有 {int} 個計畫", async function (this: LedgerWorld, count: number) {
  const user = await this.user();
  const [row] = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM plans WHERE ledger_id = $1::uuid", [user.ledgerId]);
  assert.equal(row?.count, count, "計畫數量不符");
});
Then("帳上共有 {int} 筆 {string} 支出", async function (this: LedgerWorld, count: number, title: string) {
  const user = await this.user();
  const [row] = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM transactions WHERE ledger_id = $1::uuid AND title = $2", [user.ledgerId, title]);
  assert.equal(row?.count, count, "支出數量不符");
});
