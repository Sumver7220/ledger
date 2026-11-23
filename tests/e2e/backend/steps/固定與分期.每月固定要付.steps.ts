// 權威 DSL：specs/truth/features/backend/固定與分期/dsl.md「每月固定要付句型（2026-11-23）」
import assert from "node:assert/strict";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { query } from "../../shared/db";
import type { LedgerWorld } from "../support/world";
import { parseAmount } from "../../shared/parse";

type Commitment = { month: string; total: number; fixed: number; installment: number; paid: number; remaining: number; pausedPlanCount: number };
type ForecastMonth = { month: string; total: number; fixed: number; installment: number; finishedInstallments: Array<{ planId: string; planName: string; amount: number }> };

const parseMonth = (text: string) => {
  const match = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(text.trim());
  assert.ok(match, `月份格式錯誤：${text}`);
  return `${match[1]}-${match[2].padStart(2, "0")}`;
};

async function periodFor(world: LedgerWorld, planName: string, month: string) {
  const user = await world.user();
  const plan = world.plans[planName];
  assert.ok(plan, `找不到計畫「${planName}」，請先以 Given 建立`);
  const [period] = await query<{ period_id: string; sequence: number; status: string }>(
    `SELECT period_id, sequence, status::text AS status FROM plan_periods
      WHERE ledger_id = $1 AND plan_id = $2 AND period_month = $3::date`,
    [user.ledgerId, plan.id, `${month}-01`],
  );
  assert.ok(period, `固定支出「${planName}」找不到 ${month} 的期`);
  assert.equal(period.status, "pending", `固定支出「${planName}」${month} 期應為待處理`);
  return { user, plan, period };
}

function boardBody(world: LedgerWorld) {
  const response = world.lastResponse;
  assert.ok(response, "查看固定與分期後缺少 world.lastResponse");
  assert.equal(response.status, 200, `查看固定與分期失敗（${response.status}）：${JSON.stringify(response.body)}`);
  return response.body as { month: string; commitment: Commitment; forecast: ForecastMonth[] };
}

/** 依 dsl 規則由資料庫重算所選月份已具體化的期（看板讀取時固定支出已具體化到所選月份之後 3 個月）。 */
async function recomputeCommitment(ledgerId: string, month: string) {
  const rows = await query<{ kind: string; paid: boolean; amount: number }>(
    `SELECT p.kind::text AS kind, (pp.status = 'posted') AS paid,
            CASE WHEN pp.status = 'posted' THEN COALESCE(t.amount, pp.planned_amount) ELSE pp.planned_amount END AS amount
       FROM plan_periods pp
       JOIN plans p ON p.plan_id = pp.plan_id
       LEFT JOIN transactions t ON t.transaction_id = pp.transaction_id
      WHERE pp.ledger_id = $1 AND pp.period_month = $2::date
        AND (pp.status = 'posted'
          OR (pp.status = 'pending' AND p.status = 'active' AND pp.period_month >= p.start_month
              AND (p.end_month IS NULL OR pp.period_month <= p.end_month)))`,
    [ledgerId, `${month}-01`],
  );
  const sum = (filter: (row: { kind: string; paid: boolean }) => boolean) => rows.filter(filter).reduce((total, row) => total + Number(row.amount), 0);
  const [paused] = await query<{ count: string }>(`SELECT count(*)::text AS count FROM plans WHERE ledger_id = $1 AND status = 'paused'`, [ledgerId]);
  return {
    total: sum(() => true), fixed: sum((row) => row.kind === "fixed"), installment: sum((row) => row.kind === "installment"),
    paid: sum((row) => row.paid), remaining: sum((row) => !row.paid), pausedPlanCount: Number(paused?.count ?? 0),
  };
}

Given(
  "固定支出 {string} 的 {month}那一期已記下本次，實付 {amount}",
  async function (this: LedgerWorld, planName: string, month: string, actualAmount: number) {
    const { user, plan, period } = await periodFor(this, planName, month);
    const response = await apiRequest("POST", `/plans/${plan.id}/periods/${period.sequence}/post`, { cookie: user.cookie, body: { actualAmount } });
    assert.equal(response.status, 201, `記下固定支出「${planName}」${month} 期失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const [stored] = await query<{ status: string; amount: number }>(
      `SELECT pp.status::text AS status, t.amount FROM plan_periods pp JOIN transactions t ON t.transaction_id = pp.transaction_id
        WHERE pp.period_id = $1`,
      [period.period_id],
    );
    assert.deepEqual(stored, { status: "posted", amount: actualAmount }, `固定支出「${planName}」${month} 期應以實付 ${actualAmount} 入帳`);
    if (typeof response.body?.plan?.version === "number") plan.version = response.body.plan.version;
  },
);

Given(
  "固定支出 {string} 的 {month}那一期已略過",
  async function (this: LedgerWorld, planName: string, month: string) {
    const { user, plan, period } = await periodFor(this, planName, month);
    const response = await apiRequest("POST", `/plans/${plan.id}/periods/${period.sequence}/skip`, { cookie: user.cookie });
    assert.ok(response.status >= 200 && response.status < 300, `略過固定支出「${planName}」${month} 期失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const [stored] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM plan_periods WHERE period_id = $1`,
      [period.period_id],
    );
    assert.deepEqual(stored, { status: "skipped", transaction_id: null }, `固定支出「${planName}」${month} 期應為已略過且沒有交易`);
  },
);

When(
  "{string} 查看 {month}的固定與分期",
  async function (this: LedgerWorld, userName: string, month: string) {
    const user = await this.user(userName);
    this.lastResponse = await apiRequest("GET", "/plans", { cookie: user.cookie, query: { month } });
  },
);

const commitmentFields: Record<string, keyof Commitment> = {
  合計: "total", 固定: "fixed", 分期: "installment", 已付: "paid", 還要付: "remaining", 暫停中的計畫: "pausedPlanCount",
};

Then(
  "{month}的每月固定要付如下：",
  async function (this: LedgerWorld, month: string, table: DataTable) {
    const user = await this.user();
    const { commitment } = boardBody(this);
    assert.ok(commitment, "看板回應缺少 commitment");
    assert.equal(commitment.month, month, `每月固定要付的月份應為 ${month}`);
    assert.equal(commitment.fixed + commitment.installment, commitment.total, "合計應等於固定加分期");
    assert.equal(commitment.paid + commitment.remaining, commitment.total, "合計應等於已付加還要付");
    const recomputed = await recomputeCommitment(user.ledgerId, month);
    for (const row of table.hashes()) {
      const label = row["項目"]?.trim() ?? "";
      const field = commitmentFields[label];
      assert.ok(field, `每月固定要付 DataTable 不認得的項目：${label}`);
      const expected = parseAmount(row["值"] ?? "");
      assert.equal(commitment[field], expected, `每月固定要付的「${label}」應為 ${expected}：${JSON.stringify(commitment)}`);
      assert.equal(recomputed[field as keyof typeof recomputed], expected, `由資料庫重算的「${label}」應為 ${expected}：${JSON.stringify(recomputed)}`);
    }
  },
);

Then(
  "接下來 6 個月的每月固定要付如下：",
  async function (this: LedgerWorld, table: DataTable) {
    const { commitment, forecast } = boardBody(this);
    const expected = table.hashes().map((row) => ({
      month: parseMonth(row["月份"] ?? ""),
      total: parseAmount(row["合計"] ?? ""),
      fixed: parseAmount(row["固定"] ?? ""),
      installment: parseAmount(row["分期"] ?? ""),
      finished: (row["付完的分期"] ?? "").trim()
        ? (row["付完的分期"] ?? "").split("、").map((item) => {
          const match = /^(.+?) ([\d,]+)$/.exec(item.trim());
          assert.ok(match, `付完的分期格式錯誤：${item}`);
          return { planName: match[1], amount: parseAmount(match[2]) };
        })
        : [],
    }));
    assert.equal(forecast.length, 6, "預估應恰好 6 個月");
    assert.deepEqual(
      forecast.map((item) => ({ month: item.month, total: item.total, fixed: item.fixed, installment: item.installment, finished: item.finishedInstallments.map(({ planName, amount }) => ({ planName, amount })) })),
      expected,
      "接下來 6 個月的每月固定要付不符",
    );
    assert.deepEqual(
      { total: forecast[0].total, fixed: forecast[0].fixed, installment: forecast[0].installment },
      { total: commitment.total, fixed: commitment.fixed, installment: commitment.installment },
      "預估第一個月應與 commitment 相同",
    );
  },
);

Then(
  "接下來 6 個月的每月固定要付從 {month}到 {month}，每月合計都是 {amount}",
  async function (this: LedgerWorld, fromMonth: string, toMonth: string, amount: number) {
    const { commitment, forecast } = boardBody(this);
    assert.equal(commitment.month, fromMonth, `每月固定要付的月份應為 ${fromMonth}`);
    assert.equal(forecast[0]?.month, fromMonth, `預估應從 ${fromMonth} 開始`);
    assert.equal(forecast.at(-1)?.month, toMonth, `預估應到 ${toMonth} 結束`);
    assert.deepEqual(forecast.map((item) => item.total), Array(6).fill(amount), "每月合計不符");
  },
);
