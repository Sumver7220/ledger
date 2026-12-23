// 權威 DSL：specs/truth/features/backend/互相查看/dsl.md
import assert from "node:assert/strict";
import { Given, Then, When } from "@cucumber/cucumber";
import { apiRequest, type ApiResponse } from "../support/api-client";
import { changedTables, takeSnapshot, type Snapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { ensureCategory, ensurePaymentSource } from "../../shared/reference-data";

const MONTH = "2026-11";
const CODE_PATTERN = /^[A-HJKMNP-Z2-9]{6}$/;

const partnerCodes = (world: LedgerWorld) => (world.memo.partnerCodes ??= {}) as Record<string, string>;
const previousCodes = (world: LedgerWorld) => (world.memo.previousPartnerCodes ??= {}) as Record<string, string>;
const signUpCodes = (world: LedgerWorld) => (world.memo.signUpInviteCodes ??= {}) as Record<string, string>;
const beforeSnapshots = (world: LedgerWorld) => (world.memo.beforeSnapshots ??= {}) as Record<string, Snapshot>;

/** 畫面與端點對照（dsl.md）。 */
const SCREENS: Record<string, { path: string; query?: Record<string, string> }> = {
  本月總覽: { path: "/overview", query: { month: MONTH } },
  所有紀錄: { path: "/records", query: { month: MONTH } },
  分析: { path: "/analysis", query: { fromMonth: MONTH, toMonth: MONTH } },
  當月支出: { path: "/analysis/month", query: { month: MONTH } },
  月預算: { path: `/budgets/${MONTH}` },
  固定與分期: { path: "/plans", query: { month: MONTH } },
  分類與付款來源: { path: "/settings" },
  往來款: { path: "/debts" },
};

function screen(name: string) {
  const found = SCREENS[name];
  assert.ok(found, `dsl.md 沒有這個畫面：${name}`);
  return found;
}

function codeOf(world: LedgerWorld, ownerName: string, previous = false) {
  const code = (previous ? previousCodes(world) : partnerCodes(world))[ownerName];
  assert.ok(code, `「${ownerName}」還沒有${previous ? "原本的" : ""}配對邀請碼`);
  return code;
}

/** 取句中每一位使用者的帳本快照；句首使用者的快照同時放在 world.beforeSnapshot。 */
async function snapshotAll(world: LedgerWorld, names: string[]) {
  for (const name of names) {
    const user = await world.user(name);
    beforeSnapshots(world)[name] = await takeSnapshot(user.ledgerId);
  }
  world.beforeSnapshot = beforeSnapshots(world)[names[0]];
}

async function partnerNameOf(world: LedgerWorld, userName: string): Promise<string | undefined> {
  const user = await world.user(userName);
  const [row] = await query<{ partner_id: string }>(
    `SELECT CASE WHEN user_a_id = $1 THEN user_b_id ELSE user_a_id END AS partner_id
       FROM partner_pairs WHERE unpaired_at IS NULL AND (user_a_id = $1 OR user_b_id = $1)`,
    [user.userId],
  );
  return row ? Object.values(world.users).find((candidate) => candidate.userId === row.partner_id)?.name : undefined;
}

async function createInvite(world: LedgerWorld, userName: string) {
  const user = await world.user(userName);
  const response = await apiRequest("POST", "/partner/invite", { cookie: user.cookie, idempotencyKey: false });
  assert.equal(response.status, 201, `產生配對邀請碼失敗（${response.status}）：${JSON.stringify(response.body)}`);
  partnerCodes(world)[userName] = response.body.invite.code;
  return response;
}

async function accept(world: LedgerWorld, userName: string, code: string) {
  const user = await world.user(userName);
  return apiRequest("POST", "/partner/accept", { cookie: user.cookie, body: { code }, idempotencyKey: false });
}

async function view(world: LedgerWorld, viewerName: string, ownerName: string, screenName: string) {
  const viewer = await world.user(viewerName);
  const owner = await world.user(ownerName);
  const { path, query: params } = screen(screenName);
  return apiRequest("GET", path, { cookie: viewer.cookie, query: { ...params, ledgerId: owner.ledgerId } });
}

async function transactionVersion(world: LedgerWorld, title: string) {
  const ref = world.transactions[title];
  assert.ok(ref, `情境中沒有收支「${title}」`);
  const [row] = await query<{ version: number }>(`SELECT version FROM transactions WHERE transaction_id = $1`, [ref.id]);
  return { id: ref.id, version: row.version };
}

// ── Given ──────────────────────────────────────────────

Given("{string} 已產生配對邀請碼", async function (this: LedgerWorld, userName: string) {
  await createInvite(this, userName);
  const user = await this.user(userName);
  const rows = await query(
    `SELECT 1 FROM partner_invites WHERE created_by_user_id = $1 AND code = $2 AND used_at IS NULL AND revoked_at IS NULL`,
    [user.userId, partnerCodes(this)[userName]],
  );
  assert.equal(rows.length, 1, "partner_invites 應有一列可用的邀請碼");
});

Given("{string} 已重新產生配對邀請碼", async function (this: LedgerWorld, userName: string) {
  previousCodes(this)[userName] = codeOf(this, userName);
  await createInvite(this, userName);
  const [old] = await query<{ revoked: boolean }>(`SELECT revoked_at IS NOT NULL AS revoked FROM partner_invites WHERE code = $1`, [previousCodes(this)[userName]]);
  assert.equal(old?.revoked, true, "舊的配對邀請碼應已作廢");
});

Given("{string} 已作廢配對邀請碼", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  previousCodes(this)[userName] = codeOf(this, userName);
  const response = await apiRequest("DELETE", "/partner/invite", { cookie: user.cookie });
  assert.equal(response.status, 200, `作廢配對邀請碼失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const [row] = await query<{ revoked: boolean }>(`SELECT revoked_at IS NOT NULL AS revoked FROM partner_invites WHERE code = $1`, [previousCodes(this)[userName]]);
  assert.equal(row?.revoked, true, "partner_invites 的 revoked_at 應已填入");
});

Given("{string} 的配對邀請碼已到期", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  // 以產生時間為準改成已到期（測試時鐘固定，產生時間就是「現在」），不受資料庫時區影響。
  const updated = await query<{ expires_at: Date }>(
    `UPDATE partner_invites SET expires_at = created_at - INTERVAL '1 second'
      WHERE created_by_user_id = $1 AND used_at IS NULL AND revoked_at IS NULL RETURNING expires_at`,
    [user.userId],
  );
  assert.equal(updated.length, 1, "應有一組可用的配對邀請碼被改為到期");
});

Given("{string} 已輸入 {string} 的配對邀請碼", async function (this: LedgerWorld, userName: string, ownerName: string) {
  const response = await accept(this, userName, codeOf(this, ownerName));
  assert.equal(response.status, 200, `配對失敗（${response.status}）：${JSON.stringify(response.body)}`);
});

Given("{string} 和 {string} 已互相查看帳本", async function (this: LedgerWorld, first: string, second: string) {
  await createInvite(this, first);
  const response = await accept(this, second, codeOf(this, first));
  assert.equal(response.status, 200, `配對失敗（${response.status}）：${JSON.stringify(response.body)}`);
  assert.equal(response.body.partner.ledgerId, (await this.user(first)).ledgerId, "配對對象的帳本識別不符");
});

Given("{string} 已解除互相查看", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const response = await apiRequest("DELETE", "/partner", { cookie: user.cookie });
  assert.equal(response.status, 200, `解除互相查看失敗（${response.status}）：${JSON.stringify(response.body)}`);
});

Given("{string} 已產生註冊邀請", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const response = await apiRequest("POST", "/invite", { cookie: user.cookie, idempotencyKey: false });
  assert.equal(response.status, 201, `產生註冊邀請失敗（${response.status}）：${JSON.stringify(response.body)}`);
  signUpCodes(this)[userName] = response.body.code;
});

// ── When ───────────────────────────────────────────────

When("{string} 產生配對邀請碼", async function (this: LedgerWorld, userName: string) {
  await snapshotAll(this, [userName]);
  const user = await this.user(userName);
  this.lastResponse = await apiRequest("POST", "/partner/invite", { cookie: user.cookie, idempotencyKey: false });
  if (this.lastResponse.status === 201) partnerCodes(this)[userName] = this.lastResponse.body.invite.code;
});

When("{string} 輸入 {string} 的配對邀請碼", async function (this: LedgerWorld, userName: string, ownerName: string) {
  await snapshotAll(this, [...new Set([userName, ownerName])]);
  this.lastResponse = await accept(this, userName, codeOf(this, ownerName));
});

When("{string} 輸入 {string} 原本的配對邀請碼", async function (this: LedgerWorld, userName: string, ownerName: string) {
  await snapshotAll(this, [...new Set([userName, ownerName])]);
  this.lastResponse = await accept(this, userName, codeOf(this, ownerName, true));
});

When("{string} 以小寫並夾雜空白與連字號輸入 {string} 的配對邀請碼", async function (this: LedgerWorld, userName: string, ownerName: string) {
  await snapshotAll(this, [userName, ownerName]);
  const code = codeOf(this, ownerName).toLowerCase();
  this.lastResponse = await accept(this, userName, `  ${code.slice(0, 3)} - ${code.slice(3)} `);
});

When("{string} 拿 {string} 的註冊邀請碼來配對", async function (this: LedgerWorld, userName: string, ownerName: string) {
  await snapshotAll(this, [userName, ownerName]);
  const code = signUpCodes(this)[ownerName];
  assert.ok(code, `「${ownerName}」還沒有註冊邀請`);
  this.lastResponse = await accept(this, userName, code);
});

When("{string} 解除互相查看", async function (this: LedgerWorld, userName: string) {
  const partner = await partnerNameOf(this, userName);
  await snapshotAll(this, partner ? [userName, partner] : [userName]);
  const user = await this.user(userName);
  this.lastResponse = await apiRequest("DELETE", "/partner", { cookie: user.cookie });
});

When("{string} 查看 {string} 的 {string}", async function (this: LedgerWorld, viewerName: string, ownerName: string, screenName: string) {
  await snapshotAll(this, [viewerName, ownerName]);
  this.lastResponse = await view(this, viewerName, ownerName, screenName);
  this.memo.viewedScreen = screenName;
  this.memo.viewedLedgerId = (await this.user(ownerName)).ledgerId;
});

When("{string} 查看 {string} 的 {string} 明細", async function (this: LedgerWorld, viewerName: string, ownerName: string, title: string) {
  const viewer = await this.user(viewerName);
  const owner = await this.user(ownerName);
  const { id } = await transactionVersion(this, title);
  this.lastResponse = await apiRequest("GET", `/transactions/${id}`, { cookie: viewer.cookie, query: { ledgerId: owner.ledgerId } });
});

When("{string} 在 {string} 的所有紀錄搜尋 {string}", async function (this: LedgerWorld, viewerName: string, ownerName: string, keyword: string) {
  const viewer = await this.user(viewerName);
  const owner = await this.user(ownerName);
  this.lastResponse = await apiRequest("GET", "/records", { cookie: viewer.cookie, query: { q: keyword, ledgerId: owner.ledgerId } });
});

/** 帶著對方帳本送出寫入；dsl.md 的「操作」清單。 */
async function writeWithPartnerLedger(world: LedgerWorld, viewerName: string, ownerName: string, send: (cookie: string, ledgerId: string) => Promise<ApiResponse>) {
  await snapshotAll(world, [viewerName, ownerName]);
  const viewer = await world.user(viewerName);
  const owner = await world.user(ownerName);
  world.lastResponse = await send(viewer.cookie, owner.ledgerId);
}

When("{string} 帶著 {string} 的帳本記一筆支出 {string} {amount}", async function (this: LedgerWorld, viewerName: string, ownerName: string, title: string, amount: number) {
  const owner = await this.user(ownerName);
  const body = {
    kind: "expense", amount, title, transactionDate: "2026-11-25",
    categoryId: await ensureCategory(owner.ledgerId, "餐飲"),
    paymentSourceId: await ensurePaymentSource(owner.ledgerId, "現金"), paymentMethod: "cash",
  };
  await writeWithPartnerLedger(this, viewerName, ownerName, (cookie, ledgerId) => apiRequest("POST", "/transactions", { cookie, body, query: { ledgerId } }));
});

When("{string} 帶著 {string} 的帳本把 {string} 的金額改成 {amount}", async function (this: LedgerWorld, viewerName: string, ownerName: string, title: string, amount: number) {
  const { id, version } = await transactionVersion(this, title);
  await writeWithPartnerLedger(this, viewerName, ownerName, (cookie, ledgerId) => apiRequest("PATCH", `/transactions/${id}`, { cookie, ifMatch: version, body: { amount }, query: { ledgerId } }));
});

When("{string} 帶著 {string} 的帳本刪除 {string}", async function (this: LedgerWorld, viewerName: string, ownerName: string, title: string) {
  const { id, version } = await transactionVersion(this, title);
  await writeWithPartnerLedger(this, viewerName, ownerName, (cookie, ledgerId) => apiRequest("DELETE", `/transactions/${id}`, { cookie, ifMatch: version, query: { ledgerId } }));
});

When("{string} 帶著 {string} 的帳本新增支出分類 {string}", async function (this: LedgerWorld, viewerName: string, ownerName: string, name: string) {
  await writeWithPartnerLedger(this, viewerName, ownerName, (cookie, ledgerId) => apiRequest("POST", "/categories", { cookie, body: { name, kind: "expense" }, query: { ledgerId } }));
});

When("{string} 帶著 {string} 的帳本修改 {month}的總預算", async function (this: LedgerWorld, viewerName: string, ownerName: string, month: string) {
  const owner = await this.user(ownerName);
  const current = await apiRequest("GET", `/budgets/${month}`, { cookie: owner.cookie });
  await writeWithPartnerLedger(this, viewerName, ownerName, (cookie, ledgerId) => apiRequest("PUT", `/budgets/${month}`, {
    cookie, ifMatch: current.body.version ?? 0, body: { totalBudget: 1, categoryBudgets: [], expectedIncome: null }, query: { ledgerId },
  }));
});

When("{string} 用 {string} 的識別把金額改成 {amount}", async function (this: LedgerWorld, userName: string, title: string, amount: number) {
  const { id, version } = await transactionVersion(this, title);
  const [ownerRow] = await query<{ owner_user_id: string }>(
    `SELECT l.owner_user_id FROM transactions t JOIN ledgers l ON l.ledger_id = t.ledger_id WHERE t.transaction_id = $1`, [id],
  );
  const ownerName = Object.values(this.users).find((user) => user.userId === ownerRow.owner_user_id)?.name;
  assert.ok(ownerName, `找不到「${title}」的擁有者`);
  await snapshotAll(this, [userName, ownerName]);
  const user = await this.user(userName);
  this.lastResponse = await apiRequest("PATCH", `/transactions/${id}`, { cookie: user.cookie, ifMatch: version, body: { amount } });
});

// ── Then ───────────────────────────────────────────────

async function status(world: LedgerWorld, userName: string) {
  const user = await world.user(userName);
  const response = await apiRequest("GET", "/partner", { cookie: user.cookie });
  assert.equal(response.status, 200, `讀取互相查看狀態失敗（${response.status}）：${JSON.stringify(response.body)}`);
  return { user, body: response.body };
}

Then("{string} 有一組 24 小時後到期的配對邀請碼", async function (this: LedgerWorld, userName: string) {
  const { user, body } = await status(this, userName);
  assert.equal(body.partner, null, `不應有配對對象：${JSON.stringify(body)}`);
  assert.ok(body.invite, `應有可用的配對邀請碼：${JSON.stringify(body)}`);
  assert.match(body.invite.code, CODE_PATTERN);
  assert.equal(new Date(body.invite.expiresAt).getTime() - new Date(body.invite.createdAt).getTime(), 24 * 60 * 60 * 1000, "應在 24 小時後到期");
  const rows = await query<{ code: string }>(
    `SELECT code FROM partner_invites WHERE created_by_user_id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > created_at`,
    [user.userId],
  );
  assert.deepEqual(rows.map((row) => row.code), [body.invite.code], "partner_invites 應恰有一列可用的邀請碼");
});

Then("{string} 沒有可用的配對邀請碼", async function (this: LedgerWorld, userName: string) {
  const { user, body } = await status(this, userName);
  assert.equal(body.invite, null, `不應有可用的配對邀請碼：${JSON.stringify(body)}`);
  const rows = await query(
    `SELECT 1 FROM partner_invites WHERE created_by_user_id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > created_at`,
    [user.userId],
  );
  assert.equal(rows.length, 0, "partner_invites 不應有可用的列");
});

Then("{string} 正和 {string} 互相查看帳本", async function (this: LedgerWorld, userName: string, partnerName: string) {
  const { user, body } = await status(this, userName);
  const partner = await this.user(partnerName);
  assert.ok(body.partner, `應有配對對象：${JSON.stringify(body)}`);
  assert.equal(body.partner.email, partner.email, "配對對象不符");
  assert.equal(body.partner.ledgerId, partner.ledgerId, "配對對象的帳本不符");
  assert.equal(body.invite, null, "已配對時不應有邀請碼");
  const pairs = await query<{ a: string; b: string }>(
    `SELECT user_a_id AS a, user_b_id AS b FROM partner_pairs WHERE unpaired_at IS NULL AND (user_a_id IN ($1, $2) OR user_b_id IN ($1, $2))`,
    [user.userId, partner.userId],
  );
  assert.deepEqual(pairs, [{ a: [user.userId, partner.userId].sort()[0], b: [user.userId, partner.userId].sort()[1] }], "partner_pairs 應恰有兩人的一組未解除配對");
});

Then("{string} 沒有互相查看的對象", async function (this: LedgerWorld, userName: string) {
  const { user, body } = await status(this, userName);
  assert.equal(body.partner, null, `不應有配對對象：${JSON.stringify(body)}`);
  const rows = await query(`SELECT 1 FROM partner_pairs WHERE unpaired_at IS NULL AND (user_a_id = $1 OR user_b_id = $1)`, [user.userId]);
  assert.equal(rows.length, 0, "partner_pairs 不應有未解除的配對");
});

Then(
  "{string} 查看 {string} 的 {string} 被拒絕，錯誤是 {string}",
  async function (this: LedgerWorld, viewerName: string, ownerName: string, screenName: string, message: string) {
    const response = await view(this, viewerName, ownerName, screenName);
    assert.ok(response.status >= 400, `應被拒絕，實際 ${response.status}：${JSON.stringify(response.body)}`);
    assert.equal(response.body?.error?.message, message, `錯誤原文不符：${JSON.stringify(response.body)}`);
    assert.equal(response.body?.error?.code, "ACCESS_DENIED");
    const owner = await this.user(ownerName);
    const rows = await query<{ transaction_id: string; title: string }>(`SELECT transaction_id, title FROM transactions WHERE ledger_id = $1`, [owner.ledgerId]);
    const dump = JSON.stringify(response.body);
    for (const row of rows) assert.ok(!dump.includes(row.transaction_id) && !dump.includes(row.title), `回應不應含「${row.title}」`);
  },
);

async function assertSameAsOwner(world: LedgerWorld, ownerName: string, path: string, params: Record<string, string> = {}) {
  const response = world.lastResponse;
  assert.ok(response, "尚未送出任何操作");
  assert.equal(response.status, 200, `查看應成功，實際 ${response.status}：${JSON.stringify(response.body)}`);
  const owner = await world.user(ownerName);
  const own = await apiRequest("GET", path, { cookie: owner.cookie, query: params });
  assert.equal(own.status, 200);
  assert.deepEqual(response.body, own.body, "看到的內容應與擁有者自己看到的相同");
  // 不應混入查看者自己的紀錄。
  const dump = JSON.stringify(response.body);
  for (const user of Object.values(world.users)) {
    if (user.name === ownerName) continue;
    const rows = await query<{ transaction_id: string }>(`SELECT transaction_id FROM transactions WHERE ledger_id = $1`, [user.ledgerId]);
    for (const row of rows) assert.ok(!dump.includes(row.transaction_id), `回應不應含「${user.name}」的紀錄`);
  }
}

Then("看到的內容與 {string} 自己看到的 {string} 相同", async function (this: LedgerWorld, ownerName: string, screenName: string) {
  const { path, query: params } = screen(screenName);
  await assertSameAsOwner(this, ownerName, path, params);
});

Then("看到的內容與 {string} 自己看到的 {string} 明細相同", async function (this: LedgerWorld, ownerName: string, title: string) {
  const { id } = await transactionVersion(this, title);
  await assertSameAsOwner(this, ownerName, `/transactions/${id}`);
});

Then("搜尋結果只有 {string}", function (this: LedgerWorld, title: string) {
  const response = this.lastResponse;
  assert.ok(response);
  assert.equal(response.status, 200, `搜尋應成功，實際 ${response.status}：${JSON.stringify(response.body)}`);
  const items: { transaction?: { title: string } }[] = response.body.items ?? [];
  assert.deepEqual(items.map((item) => item.transaction?.title), [title], `搜尋結果不符：${JSON.stringify(response.body)}`);
});

Then("{string} 和 {string} 的帳本內容都與操作前相同", async function (this: LedgerWorld, first: string, second: string) {
  for (const name of [first, second]) {
    const before = beforeSnapshots(this)[name];
    assert.ok(before, `「${name}」沒有操作前快照`);
    const after = await takeSnapshot((await this.user(name)).ledgerId);
    const changed = changedTables(before, after).filter((table) => table !== "data_imports" && table !== "data_import_mappings");
    assert.deepEqual(changed, [], `「${name}」的帳本有變動：${changed.join("、")}`);
  }
});

Then("{string} 的帳上有 {string}", async function (this: LedgerWorld, userName: string, title: string) {
  const user = await this.user(userName);
  const rows = await query(`SELECT 1 FROM transactions WHERE ledger_id = $1 AND title = $2`, [user.ledgerId, title]);
  assert.equal(rows.length, 1, `「${userName}」的帳上應恰有一筆「${title}」`);
  const response = await apiRequest("GET", "/records", { cookie: user.cookie, query: { q: title } });
  assert.ok(JSON.stringify(response.body).includes(title), `「${userName}」的所有紀錄找不到「${title}」`);
});

Then("{string} 的帳上沒有 {string}", async function (this: LedgerWorld, userName: string, title: string) {
  const user = await this.user(userName);
  const rows = await query(`SELECT 1 FROM transactions WHERE ledger_id = $1 AND title = $2`, [user.ledgerId, title]);
  assert.equal(rows.length, 0, `「${userName}」的帳上不應有「${title}」`);
});

const quotedList = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);

Then(/^看到的紀錄只有 ((?:"[^"]+"、?)+)$/, async function (this: LedgerWorld, list: string) {
  const response = this.lastResponse;
  assert.ok(response);
  assert.equal(response.status, 200, `查看應成功，實際 ${response.status}：${JSON.stringify(response.body)}`);
  const items: { recordType: string; transaction?: { title: string } }[] = response.body.items;
  assert.deepEqual(items.map((item) => item.transaction?.title).sort(), quotedList(list).sort(), `紀錄不符：${JSON.stringify(items)}`);
  assert.ok(items.every((item) => item.recordType !== "debt"), "不應列出往來款");
  assert.equal(response.body.counts.debt, 0, "往來款筆數應為 0");
  // 擁有者自己仍看得到往來款。
  const owner = Object.values(this.users).find((user) => user.ledgerId === this.memo.viewedLedgerId);
  if (owner) {
    const own = await apiRequest("GET", "/records", { cookie: owner.cookie, query: { month: MONTH } });
    assert.ok(own.body.counts.debt > 0, "擁有者自己的所有紀錄應仍有往來款");
  }
});

Then("回應中不含往來對象 {string}", async function (this: LedgerWorld, counterparty: string) {
  const response = this.lastResponse;
  assert.ok(response);
  const dump = JSON.stringify(response.body);
  assert.ok(!dump.includes(counterparty), `回應不應含往來對象「${counterparty}」`);
  const ledgerId = this.memo.viewedLedgerId as string | undefined;
  if (ledgerId) {
    const debts = await query<{ debt_id: string }>(`SELECT debt_id FROM debts WHERE ledger_id = $1`, [ledgerId]);
    for (const debt of debts) assert.ok(!dump.includes(debt.debt_id), "回應不應含往來的識別");
  }
});

Then("看到的總覽待收回與待歸還都是 0，也沒有到期的往來", function (this: LedgerWorld) {
  const response = this.lastResponse;
  assert.ok(response);
  assert.equal(response.status, 200, `查看應成功，實際 ${response.status}：${JSON.stringify(response.body)}`);
  assert.equal(response.body.debtSummary.receivableTotal, 0);
  assert.equal(response.body.debtSummary.payableTotal, 0);
  assert.deepEqual(response.body.actionItems.dueDebts, []);
});

Then("看到的總覽收支與 {string} 自己看到的相同", async function (this: LedgerWorld, ownerName: string) {
  const owner = await this.user(ownerName);
  const own = await apiRequest("GET", "/overview", { cookie: owner.cookie, query: { month: MONTH } });
  const seen = this.lastResponse!.body;
  for (const key of ["totals", "budget", "recentTransactions"] as const) assert.deepEqual(seen[key], own.body[key], `${key} 應相同`);
  assert.deepEqual(seen.actionItems.fixedPeriods, own.body.actionItems.fixedPeriods);
  assert.deepEqual(seen.actionItems.installmentPeriods, own.body.actionItems.installmentPeriods);
  assert.ok(own.body.debtSummary.receivableTotal > 0, "擁有者自己的總覽應仍有待收回");
});
