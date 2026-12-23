// 權威 DSL：specs/truth/features/backend/設定/dsl.md「第一次使用」
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { createTestAccount } from "../../shared/users";

const ledgersOf = (userId: string) => query<{ ledger_id: string }>(`SELECT ledger_id FROM ledgers WHERE owner_user_id = $1`, [userId]);

Given("{string} 還沒有帳本", async function (this: LedgerWorld, userName: string) {
  assert.ok(!this.users[userName], `「${userName}」已經有帳本`);
  this.users[userName] = { ...(await createTestAccount(userName)), ledgerId: "" };
  this.currentUserName ??= userName;
  assert.equal((await ledgersOf(this.users[userName].userId)).length, 0, `「${userName}」不應有帳本`);
});

async function openSettings(world: LedgerWorld, userName: string, times: number) {
  const user = await world.user(userName);
  const responses = await Promise.all(Array.from({ length: times }, () => apiRequest("GET", "/settings", { cookie: user.cookie })));
  for (const response of responses) assert.equal(response.status, 200, `GET /settings 失敗（${response.status}）：${JSON.stringify(response.body)}`);
  world.lastResponse = responses.at(-1);
  const [ledger] = await ledgersOf(user.userId);
  assert.ok(ledger, `「${userName}」第一次使用後應有帳本`);
  user.ledgerId = ledger.ledger_id;
}

When("{string} 第一次打開設定", function (this: LedgerWorld, userName: string) {
  return openSettings(this, userName, 1);
});

When("{string} 第一次打開設定，同時送出 {int} 個請求", function (this: LedgerWorld, userName: string, times: number) {
  return openSettings(this, userName, times);
});

Then("{string} 只有一本帳本與一個付款來源 {string}", async function (this: LedgerWorld, userName: string, sourceName: string) {
  const user = await this.user(userName);
  assert.equal((await ledgersOf(user.userId)).length, 1, `「${userName}」應只有一本帳本`);
  const sources = await query<{ name: string; archived: boolean }>(`SELECT name, archived_at IS NOT NULL AS archived FROM payment_sources WHERE ledger_id = $1`, [user.ledgerId]);
  assert.deepEqual(sources.map((row) => ({ ...row })), [{ name: sourceName, archived: false }]);
});
