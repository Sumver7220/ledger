// 權威 DSL：specs/truth/features/frontend/固定與分期/dsl.md「每月固定要付句型（2026-11-23）」
import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { formatLedgerMonth } from "@/shared/ui/ledger-month";
import { Given, Then } from "../support/fixtures";
import type { FrontendWorld } from "../support/world";

type Commitment = { month: string; total: number; fixed: number; installment: number; paid: number; remaining: number; pausedPlanCount: number };
type ForecastMonth = { month: string; total: number; finishedInstallments: Array<{ planName: string; amount: number }> };
type Board = { plans: Array<{ planId: string; name: string; version: number }>; commitment: Commitment; forecast: ForecastMonth[] };

// 畫面上的金額帶 $（2026-12-13）。
const plain = (value: number) => `$${new Intl.NumberFormat("zh-TW").format(value)}`;

async function board(world: FrontendWorld) {
  const response = await world.api<Board>("GET", "/plans", {});
  assert.equal(response.status, 200, `讀取固定與分期失敗（${response.status}）：${JSON.stringify(response.body)}`);
  return response.body;
}

async function planNamed(world: FrontendWorld, planName: string) {
  const plan = (await board(world)).plans.find((item) => item.name === planName);
  assert.ok(plan, `找不到計畫「${planName}」`);
  return plan;
}

const summary = (world: FrontendWorld) => world.page.getByRole("region", { name: "每月固定要付", exact: true });

Given(
  "固定支出 {string} 的 {month}那一期已記下本次",
  async ({ world }: { world: FrontendWorld }, planName: string, month: string) => {
    const plan = await planNamed(world, planName);
    const detail = await world.api<{ periods?: Array<{ sequence: number; periodMonth: string; status: string }> }>("GET", `/plans/${plan.planId}`, {});
    assert.equal(detail.status, 200, `讀取計畫「${planName}」失敗（${detail.status}）`);
    const period = detail.body.periods?.find((item) => item.periodMonth === month);
    assert.ok(period, `固定支出「${planName}」找不到 ${month} 的期`);
    const posted = await world.api("POST", `/plans/${plan.planId}/periods/${period.sequence}/post`, {});
    assert.equal(posted.status, 201, `記下固定支出「${planName}」${month} 期失敗（${posted.status}）：${JSON.stringify(posted.body)}`);
  },
);

Given(
  "計畫 {string} 已暫停",
  async ({ world }: { world: FrontendWorld }, planName: string) => {
    const plan = await planNamed(world, planName);
    const response = await world.api("POST", `/plans/${plan.planId}/status`, {
      ifMatch: plan.version,
      body: { targetStatus: "paused", effectiveMonth: "2026-11" },
    });
    assert.equal(response.status, 200, `暫停計畫「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
  },
);

Then(
  "摘要顯示每月固定要付 {amount}，固定 {amount}、分期 {amount}",
  async ({ world }: { world: FrontendWorld }, total: number, fixed: number, installment: number) => {
    const region = summary(world);
    await expect(region.locator(".plan-figure-value")).toHaveText(plain(total));
    await expect(region.locator(".plan-commitment-split")).toHaveText(`固定 ${plain(fixed)}・分期 ${plain(installment)}`);
    const { commitment } = await board(world);
    assert.deepEqual({ total: commitment.total, fixed: commitment.fixed, installment: commitment.installment }, { total, fixed, installment }, "commitment 與畫面不符");
  },
);

Then(
  "摘要顯示已付 {amount}、還要付 {amount}",
  async ({ world }: { world: FrontendWorld }, paid: number, remaining: number) => {
    const region = summary(world);
    const total = paid + remaining;
    await expect(region.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(total > 0 ? Math.round((paid / total) * 100) : 0));
    await expect(region.locator(".plan-commitment-legend")).toHaveText(`已付 ${plain(paid)}還要付 ${plain(remaining)}`);
    const { commitment } = await board(world);
    assert.deepEqual({ paid: commitment.paid, remaining: commitment.remaining }, { paid, remaining }, "commitment 已付／還要付與畫面不符");
  },
);

Then(
  "摘要註明 {string}",
  async ({ world }: { world: FrontendWorld }, text: string) => {
    await expect(summary(world).getByText(text, { exact: true })).toBeVisible();
    const count = Number(/(\d+)/.exec(text)?.[1]);
    assert.equal((await board(world)).commitment.pausedPlanCount, count, "pausedPlanCount 與畫面不符");
  },
);

Then(
  "接下來 6 個月顯示如下：",
  async ({ world }: { world: FrontendWorld }, table: { hashes(): Array<Record<string, string>> }) => {
    const rows = table.hashes().map((row) => {
      const match = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(row["月份"]?.trim() ?? "");
      assert.ok(match, `月份格式錯誤：${row["月份"]}`);
      const month = `${match[1]}-${match[2].padStart(2, "0")}`;
      const amount = Number((row["金額"] ?? "").replace(/,/g, ""));
      const tag = (row["標示"] ?? "").trim();
      return { month, amount, tag, label: [`${formatLedgerMonth(month)} ${plain(amount)}`, ...(tag ? [tag] : [])].join("，") };
    });
    const items = world.page.getByRole("list", { name: "接下來 6 個月", exact: true }).getByRole("listitem");
    await expect(items).toHaveCount(rows.length);
    for (const [index, row] of rows.entries()) {
      const item = items.nth(index);
      await expect(item).toHaveAccessibleName(row.label);
      if (row.tag) await expect(item.locator(".plan-forecast-tag")).toHaveText(row.tag);
      else await expect(item.locator(".plan-forecast-tag")).toHaveCount(0);
    }
    const { forecast } = await board(world);
    assert.deepEqual(forecast.map((item) => ({ month: item.month, amount: item.total })), rows.map(({ month, amount }) => ({ month, amount })), "forecast 與畫面不符");
  },
);
