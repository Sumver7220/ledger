// 權威 DSL：specs/truth/features/backend/總覽與查詢/dsl.md「每月固定要付句型（2026-11-23）」
import assert from "node:assert/strict";
import { Then } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import type { LedgerWorld } from "../support/world";

Then(
  "總覽的每月固定要付為 {amount}，還要付 {amount}，與固定與分期看板相同",
  async function (this: LedgerWorld, total: number, remaining: number) {
    const user = await this.user();
    const overview = this.lastResponse;
    assert.ok(overview, "查看總覽後缺少 world.lastResponse");
    assert.equal(overview.status, 200, `查看總覽失敗（${overview.status}）`);
    const commitment = overview.body?.commitment;
    assert.ok(commitment, `總覽回應缺少 commitment：${JSON.stringify(overview.body)}`);
    assert.equal(commitment.total, total, "總覽的每月固定要付不符");
    assert.equal(commitment.remaining, remaining, "總覽的還要付不符");
    // 每月固定要付只是提醒：本月支出只含已記下的部分。
    assert.equal(overview.body.totals.expense, commitment.paid, "本月支出不應包含還要付的金額");

    const board = await apiRequest("GET", "/plans", { cookie: user.cookie, query: { month: overview.body.month } });
    assert.equal(board.status, 200, `查看固定與分期看板失敗（${board.status}）`);
    assert.deepEqual(commitment, board.body.commitment, "總覽與固定與分期看板的每月固定要付不同");
  },
);
