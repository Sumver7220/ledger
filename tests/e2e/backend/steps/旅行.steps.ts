// 權威 DSL：specs/truth/features/backend/旅行/dsl.md
import assert from "node:assert/strict";
import { BeforeStep, Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { apiRequest, type ApiResponse } from "../support/api-client";
import { changedTables, takeSnapshot, type Snapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { blankToUndefined, parseAmount } from "../../shared/parse";
import { ensureCategory, ensurePaymentSource } from "../../shared/reference-data";

type TripRef = { id: string; owner: string; companion: string };

const CATEGORY: Record<string, string> = { 餐飲: "food", 交通: "transport", 住宿: "lodging", 購物: "shopping", 門票: "tickets", 其他: "other" };
const CATEGORY_NAME = Object.fromEntries(Object.entries(CATEGORY).map(([name, value]) => [value, name]));
const METHOD: Record<string, string> = { 刷卡: "card", 現金: "cash", 台幣: "twd" };
const MEMBERSHIP: Record<string, string> = { 未邀請: "none", 等待回覆: "invited", 已加入: "joined" };
const KIND_LABEL: Record<string, string> = { expense: "一般支出", split_payment: "代墊付款", paid_by_other: "他人代付", income: "一般收入" };
const DIRECTION: Record<string, string> = { 代墊: "advanced", 他人代付: "paid_by_other", 借給別人: "lent", 向別人借: "borrowed" };
const TODAY = "2026-11-25";

const trips = (world: LedgerWorld) => (world.memo.trips ??= {}) as Record<string, TripRef>;
const snapshots = (world: LedgerWorld) => (world.memo.beforeSnapshots ??= {}) as Record<string, Snapshot>;

function tripRef(world: LedgerWorld, name: string) {
  const ref = trips(world)[name];
  assert.ok(ref, `情境中沒有旅行「${name}」`);
  return ref;
}

const amountText = (text: string) => text.replaceAll(",", "").trim();

async function readTrip(world: LedgerWorld, tripName: string, viewerName?: string) {
  const ref = tripRef(world, tripName);
  const viewer = await world.user(viewerName ?? ref.owner);
  const response = await apiRequest("GET", `/trips/${ref.id}`, { cookie: viewer.cookie });
  assert.equal(response.status, 200, `讀取旅行「${tripName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
  return response.body;
}

async function findExpense(world: LedgerWorld, tripName: string, title: string) {
  const trip = await readTrip(world, tripName);
  const expense = trip.expenses.find((item: { title: string }) => item.title === title);
  assert.ok(expense, `旅行「${tripName}」沒有支出「${title}」：${JSON.stringify(trip.expenses)}`);
  return expense;
}

/** 句中提到的每位使用者都取快照；句首使用者的快照也放到 world.beforeSnapshot。 */
async function snapshotUsers(world: LedgerWorld, names: string[]) {
  for (const name of new Set(names)) {
    const user = await world.user(name);
    snapshots(world)[name] = await takeSnapshot(user.ledgerId);
  }
  world.beforeSnapshot = snapshots(world)[names[0]];
}

async function tripUsers(world: LedgerWorld, tripName: string) {
  const ref = tripRef(world, tripName);
  return world.users[ref.companion] ? [ref.owner, ref.companion] : [ref.owner];
}

function party(ref: TripRef, name: string) {
  if (name === ref.owner) return "owner";
  if (name === ref.companion) return "companion";
  throw new Error(`「${name}」不是旅行的成員（${ref.owner}、${ref.companion}）`);
}

function split(ref: TripRef, text: string) {
  if (text === "平分") return "equal";
  const match = /^(.+)的$/.exec(text);
  assert.ok(match, `怎麼分必須是 平分 或 {名稱}的：${text}`);
  return party(ref, match[1]);
}

type ExpenseFields = Record<string, string | undefined>;
type ApiExpense = { spentOn: string; title: string; tripCategory: string; method: string; foreignAmount: string | null; twdAmount: number; payer: string; split: string; paymentSource: { name: string } | null; merchant: string | null };

/** 支出表格（dsl.md「支出表格」）→ TripExpenseInput。空白欄位不送。 */
async function expenseBody(world: LedgerWorld, ref: TripRef, fields: ExpenseFields) {
  const owner = await world.user(ref.owner);
  const method = fields["付款方式"] ? METHOD[fields["付款方式"]] : undefined;
  const payer = fields["誰付"] ? party(ref, fields["誰付"]) : undefined;
  const body: Record<string, unknown> = {
    spentOn: fields["日期"],
    title: fields["項目"],
    tripCategory: fields["分類"] ? CATEGORY[fields["分類"]] : undefined,
    method,
    payer,
    split: fields["怎麼分"] ? split(ref, fields["怎麼分"]) : undefined,
  };
  if (fields["外幣"]) body.foreignAmount = amountText(fields["外幣"]);
  if (fields["台幣"]) body.twdAmount = parseAmount(fields["台幣"]);
  if (fields["商家"]) body.merchant = fields["商家"];
  if (payer === "owner" && method !== "cash") {
    body.paymentSourceId = await ensurePaymentSource(owner.ledgerId, fields["付款來源"] ?? "主要信用卡");
  } else if (payer === "companion" && method !== "cash" && fields["付款來源"]) {
    body.paymentSourceId = await sourceByName(world, ref, fields["付款來源"]);
  }
  return body;
}

/** 同行的人付款時的付款來源：先找同行的人帳本，沒有時找建立者帳本（用來測選錯人的卡）。 */
async function sourceByName(world: LedgerWorld, ref: TripRef, name: string) {
  const companion = world.users[ref.companion] ? await world.user(ref.companion) : null;
  const owner = await world.user(ref.owner);
  for (const ledgerId of [companion?.ledgerId, owner.ledgerId]) {
    if (!ledgerId) continue;
    const [found] = await query<{ payment_source_id: string }>(`SELECT payment_source_id FROM payment_sources WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`, [ledgerId, name]);
    if (found) return found.payment_source_id;
  }
  assert.ok(companion, `找不到付款來源「${name}」`);
  return ensurePaymentSource(companion.ledgerId, name);
}

const rowFields = (row: Record<string, string>): ExpenseFields =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, blankToUndefined(value)]));

/** API 回傳的支出 → 支出表格欄位，供「改為」套用差異。 */
async function fieldsOfExpense(_world: LedgerWorld, ref: TripRef, expense: ApiExpense): Promise<ExpenseFields> {
  const methodName = Object.entries(METHOD).find(([, value]) => value === expense.method)?.[0];
  const splitName = expense.split === "equal" ? "平分" : `${expense.split === "owner" ? ref.owner : ref.companion}的`;
  return {
    日期: expense.spentOn,
    項目: expense.title,
    分類: CATEGORY_NAME[expense.tripCategory],
    付款方式: methodName,
    外幣: expense.method === "twd" ? undefined : expense.foreignAmount ?? undefined,
    台幣: expense.method === "cash" ? undefined : String(expense.twdAmount),
    誰付: expense.payer === "owner" ? ref.owner : ref.companion,
    怎麼分: splitName,
    付款來源: expense.paymentSource?.name,
    商家: expense.merchant ?? undefined,
  };
}

async function postExpense(world: LedgerWorld, userName: string, tripName: string, fields: ExpenseFields) {
  const ref = tripRef(world, tripName);
  const user = await world.user(userName);
  return apiRequest("POST", `/trips/${ref.id}/expenses`, { cookie: user.cookie, body: await expenseBody(world, ref, fields) });
}

async function putExpense(world: LedgerWorld, userName: string, tripName: string, title: string, changes: ExpenseFields, version?: number) {
  const ref = tripRef(world, tripName);
  const user = await world.user(userName);
  const expense = await findExpense(world, tripName, title);
  const fields = { ...(await fieldsOfExpense(world, ref, expense)), ...changes };
  // 換付款的人時，原本那個人的卡不再適用（同表單換人時清掉付款來源）。
  if (changes["誰付"] && !("付款來源" in changes)) fields["付款來源"] = undefined;
  return apiRequest("PUT", `/trips/${ref.id}/expenses/${expense.expenseId}`, {
    cookie: user.cookie,
    ifMatch: version ?? expense.version,
    body: await expenseBody(world, ref, fields),
  });
}

async function createTrip(world: LedgerWorld, userName: string, tripName: string, startDate: string, endDate: string, currency: string, companion: string) {
  const user = await world.user(userName);
  const [existing] = await query<{ counterparty_id: string }>(
    `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
    [user.ledgerId, companion],
  );
  const cashPaymentSourceId = await ensurePaymentSource(user.ledgerId, "現金");
  const response = await apiRequest("POST", "/trips", {
    cookie: user.cookie,
    body: {
      name: tripName,
      startDate,
      endDate,
      currency,
      companion: existing ? { counterpartyId: existing.counterparty_id } : { newName: companion },
      cashPaymentSourceId,
    },
  });
  if (response.status === 201) trips(world)[tripName] = { id: response.body.tripId, owner: userName, companion };
  return response;
}

async function invite(world: LedgerWorld, tripName: string) {
  const ref = tripRef(world, tripName);
  const owner = await world.user(ref.owner);
  return apiRequest("POST", `/trips/${ref.id}/invitation`, { cookie: owner.cookie, idempotencyKey: false });
}

async function accept(world: LedgerWorld, userName: string, tripName: string, counterpartyName: string) {
  const ref = tripRef(world, tripName);
  const user = await world.user(userName);
  return apiRequest("POST", `/trips/${ref.id}/membership/accept`, { cookie: user.cookie, body: { counterparty: { newName: counterpartyName } } });
}

async function setMapping(world: LedgerWorld, userName: string, tripName: string, tripCategory: string, categoryName: string) {
  const ref = tripRef(world, tripName);
  const user = await world.user(userName);
  const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
  return apiRequest("PUT", `/trips/${ref.id}/category-mapping`, {
    cookie: user.cookie,
    body: { items: [{ tripCategory: CATEGORY[tripCategory], categoryId }] },
  });
}

async function settle(world: LedgerWorld, userName: string, tripName: string, settledOn: string) {
  const ref = tripRef(world, tripName);
  const user = await world.user(userName);
  return apiRequest("POST", `/trips/${ref.id}/settlement`, { cookie: user.cookie, body: { settledOn } });
}

function expectOk(response: ApiResponse, what: string) {
  assert.ok(response.status >= 200 && response.status < 300, `${what}失敗（${response.status}）：${JSON.stringify(response.body)}`);
}

async function transactionIn(world: LedgerWorld, userName: string, title: string) {
  const user = await world.user(userName);
  const rows = await query<{ transaction_id: string; version: number }>(
    `SELECT transaction_id, version FROM transactions WHERE ledger_id = $1 AND title = $2`,
    [user.ledgerId, title],
  );
  return rows;
}

// 共用句型（收支 DSL）以 world.transactions[項目] 找交易；兩本帳本都有同名紀錄時，依句首使用者指到他自己帳本的那筆。
BeforeStep(async function (this: LedgerWorld, { pickleStep }) {
  if (!this.memo.trips) return;
  const match = /^"([^"]+)" (?:把|刪除) "([^"]+)"/.exec(pickleStep.text);
  if (!match || !this.users[match[1]]) return;
  const [row] = await transactionIn(this, match[1], match[2]);
  if (row) this.transactions[match[2]] = { id: row.transaction_id, version: row.version };
  // 之後的「"{使用者}" 的帳本內容與操作前相同」要用到這位使用者的快照。
  snapshots(this)[match[1]] = await takeSnapshot(this.users[match[1]].ledgerId);
});

// ── Given ──────────────────────────────────────────────

Given("{string} 建立了旅行 {string}，同行 {string}", async function (this: LedgerWorld, userName: string, tripName: string, companion: string) {
  const response = await createTrip(this, userName, tripName, "2026-11-20", "2026-11-23", "HKD", companion);
  assert.equal(response.status, 201, `建立旅行失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const rows = await query(`SELECT 1 FROM trip_category_mappings WHERE trip_id = $1`, [response.body.tripId]);
  assert.equal(rows.length, 6, "建立者應有六列分類對應");
});

// 也用作 When：結果放在 world.lastResponse，由後續 Then 判斷成功或被拒絕。
Given("{string} 邀請 {string} 加入旅行 {string}", async function (this: LedgerWorld, owner: string, companion: string, tripName: string) {
  await snapshotUsers(this, [owner, companion]);
  this.lastResponse = await invite(this, tripName);
});

Given("{string} 已加入旅行 {string}", async function (this: LedgerWorld, userName: string, tripName: string) {
  const ref = tripRef(this, tripName);
  expectOk(await invite(this, tripName), "邀請");
  expectOk(await accept(this, userName, tripName, ref.owner), "接受邀請");
  const [member] = await query<{ status: string }>(`SELECT status::text AS status FROM trip_members WHERE trip_id = $1`, [ref.id]);
  assert.equal(member?.status, "joined");
});

Given("旅行 {string} 有換匯：{date} 付台幣 {amount} 換到外幣 {amount}", async function (this: LedgerWorld, tripName: string, date: string, twd: number, foreign: number) {
  const ref = tripRef(this, tripName);
  const owner = await this.user(ref.owner);
  const response = await apiRequest("POST", `/trips/${ref.id}/exchanges`, { cookie: owner.cookie, body: { exchangedOn: date, twdAmount: twd, foreignAmount: String(foreign) } });
  assert.equal(response.status, 201, `記換匯失敗（${response.status}）：${JSON.stringify(response.body)}`);
});

When("{string} 在旅行 {string} 記下換匯：{date} 付台幣 {amount} 換到外幣 {amount}", async function (this: LedgerWorld, userName: string, tripName: string, date: string, twd: number, foreign: number) {
  const user = await this.user(userName);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("POST", `/trips/${tripRef(this, tripName).id}/exchanges`, { cookie: user.cookie, body: { exchangedOn: date, twdAmount: twd, foreignAmount: String(foreign) } });
});

When("{string} 把旅行 {string} 的日期改為 {date} 到 {date}", async function (this: LedgerWorld, userName: string, tripName: string, start: string, end: string) {
  const user = await this.user(userName);
  const trip = await readTrip(this, tripName);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("PATCH", `/trips/${trip.tripId}`, { cookie: user.cookie, ifMatch: trip.version, body: { startDate: start, endDate: end } });
});

When("{string} 把旅行 {string} 的現金付款來源改為 {string}", async function (this: LedgerWorld, userName: string, tripName: string, sourceName: string) {
  const ref = tripRef(this, tripName);
  const user = await this.user(userName);
  const owner = await this.user(ref.owner);
  const trip = await readTrip(this, tripName);
  const sourceId = await ensurePaymentSource(owner.ledgerId, sourceName);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("PATCH", `/trips/${trip.tripId}`, { cookie: user.cookie, ifMatch: trip.version, body: { cashPaymentSourceId: sourceId } });
});

Given("旅行 {string} 已有以下支出：", async function (this: LedgerWorld, tripName: string, table: DataTable) {
  const ref = tripRef(this, tripName);
  for (const row of table.hashes()) {
    const response = await postExpense(this, ref.owner, tripName, rowFields(row));
    assert.equal(response.status, 201, `記旅行支出「${row["項目"]}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
  }
});

Given("{string} 已把旅行 {string} 的 {string} 對應到自己的分類 {string}", async function (this: LedgerWorld, userName: string, tripName: string, tripCategory: string, categoryName: string) {
  expectOk(await setMapping(this, userName, tripName, tripCategory, categoryName), "設定分類對應");
});

Given("{string} 已在 {date} 結清旅行 {string}", async function (this: LedgerWorld, userName: string, date: string, tripName: string) {
  expectOk(await settle(this, userName, tripName, date), "結清旅行");
});

Given("{string} 有支出分類 {string}、{string}", async function (this: LedgerWorld, userName: string, first: string, second: string) {
  const user = await this.user(userName);
  for (const name of [first, second]) await ensureCategory(user.ledgerId, name, "expense");
});

Given("{string} 在另一台裝置讀到旅行 {string} 的 {string} 之後，已把台幣改為 {amount}", async function (this: LedgerWorld, userName: string, tripName: string, title: string, amount: number) {
  const expense = await findExpense(this, tripName, title);
  this.staleVersion[title] = expense.version;
  expectOk(await putExpense(this, userName, tripName, title, { 台幣: String(amount) }), "修改旅行支出");
});

// ── When ───────────────────────────────────────────────

When("{string} 建立旅行 {string}：{date} 到 {date}，外幣 {word}，同行 {string}", async function (this: LedgerWorld, userName: string, tripName: string, start: string, end: string, currency: string, companion: string) {
  await snapshotUsers(this, [userName]);
  this.lastResponse = await createTrip(this, userName, tripName, start, end, currency, companion);
});

When("{string} 接受旅行 {string} 的邀請，往來對象為新對象 {string}", async function (this: LedgerWorld, userName: string, tripName: string, counterpartyName: string) {
  await snapshotUsers(this, [userName, tripRef(this, tripName).owner]);
  this.lastResponse = await accept(this, userName, tripName, counterpartyName);
});

When("{string} 拒絕旅行 {string} 的邀請", async function (this: LedgerWorld, userName: string, tripName: string) {
  await snapshotUsers(this, [userName]);
  const user = await this.user(userName);
  this.lastResponse = await apiRequest("POST", `/trips/${tripRef(this, tripName).id}/membership/decline`, { cookie: user.cookie, idempotencyKey: false });
});

When("{string} 在旅行 {string} 記下支出：", async function (this: LedgerWorld, userName: string, tripName: string, table: DataTable) {
  const [row] = table.hashes();
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await postExpense(this, userName, tripName, rowFields(row));
});

When("{string} 把旅行 {string} 的 {string} 改為：", async function (this: LedgerWorld, userName: string, tripName: string, title: string, table: DataTable) {
  const changes: ExpenseFields = {};
  for (const row of table.hashes()) changes[row["欄位"]] = blankToUndefined(row["值"]);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await putExpense(this, userName, tripName, title, changes);
});

When("{string} 以讀到的版本把旅行 {string} 的 {string} 台幣改為 {amount}", async function (this: LedgerWorld, userName: string, tripName: string, title: string, amount: number) {
  const version = this.staleVersion[title];
  assert.ok(version !== undefined, `沒有記下「${title}」讀到的版本`);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await putExpense(this, userName, tripName, title, { 台幣: String(amount) }, version);
});

When("{string} 刪除旅行 {string} 的 {string}", async function (this: LedgerWorld, userName: string, tripName: string, title: string) {
  const ref = tripRef(this, tripName);
  const user = await this.user(userName);
  const expense = await findExpense(this, tripName, title);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("DELETE", `/trips/${ref.id}/expenses/${expense.expenseId}`, { cookie: user.cookie, ifMatch: expense.version });
});

async function exchangeOn(world: LedgerWorld, tripName: string, date: string) {
  const trip = await readTrip(world, tripName);
  const exchange = trip.exchanges.find((item: { exchangedOn: string }) => item.exchangedOn === date);
  assert.ok(exchange, `旅行「${tripName}」沒有 ${date} 的換匯`);
  return exchange;
}

When("{string} 把旅行 {string} {date} 的換匯改為付台幣 {amount} 換到外幣 {amount}", async function (this: LedgerWorld, userName: string, tripName: string, date: string, twd: number, foreign: number) {
  const ref = tripRef(this, tripName);
  const user = await this.user(userName);
  const exchange = await exchangeOn(this, tripName, date);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("PUT", `/trips/${ref.id}/exchanges/${exchange.exchangeId}`, {
    cookie: user.cookie,
    ifMatch: exchange.version,
    body: { exchangedOn: date, twdAmount: twd, foreignAmount: String(foreign) },
  });
});

When("{string} 刪除旅行 {string} {date} 的換匯", async function (this: LedgerWorld, userName: string, tripName: string, date: string) {
  const ref = tripRef(this, tripName);
  const user = await this.user(userName);
  const exchange = await exchangeOn(this, tripName, date);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("DELETE", `/trips/${ref.id}/exchanges/${exchange.exchangeId}`, { cookie: user.cookie, ifMatch: exchange.version });
});

When("{string} 在往來款結清 {string} 那筆 {string} 的代墊 {amount}", async function (this: LedgerWorld, userName: string, counterpartyName: string, title: string, amount: number) {
  const user = await this.user(userName);
  const [debt] = await query<{ debt_id: string }>(
    `SELECT d.debt_id FROM debts d JOIN counterparties c ON c.counterparty_id = d.counterparty_id
      WHERE d.ledger_id = $1 AND c.name = $2 AND d.description = $3 AND d.direction = 'advanced'`,
    [user.ledgerId, counterpartyName, title],
  );
  assert.ok(debt, `「${userName}」帳本沒有 ${counterpartyName} 那筆「${title}」的代墊`);
  await snapshotUsers(this, [userName]);
  this.lastResponse = await apiRequest("POST", `/debts/${debt.debt_id}/settlements`, { cookie: user.cookie, body: { amount, settledOn: TODAY } });
});

When("{string} 對 {string} 記下 {date} 的退款 {amount}", async function (this: LedgerWorld, userName: string, title: string, date: string, amount: number) {
  const [row] = await transactionIn(this, userName, title);
  assert.ok(row, `「${userName}」帳本沒有「${title}」`);
  const user = await this.user(userName);
  await snapshotUsers(this, [userName]);
  this.lastResponse = await apiRequest("POST", `/transactions/${row.transaction_id}/refunds`, { cookie: user.cookie, body: { refundDate: date, amount, selfAmount: amount } });
});

When("{string} 查看旅行 {string}", async function (this: LedgerWorld, userName: string, tripName: string) {
  const ref = trips(this)[tripName];
  const user = await this.user(userName);
  this.lastResponse = await apiRequest("GET", `/trips/${ref?.id ?? "00000000-0000-0000-0000-000000000000"}`, { cookie: user.cookie });
});

When("{string} 在 {date} 結清旅行 {string}", async function (this: LedgerWorld, userName: string, date: string, tripName: string) {
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await settle(this, userName, tripName, date);
});

When("{string} 取消旅行 {string} 的結清", async function (this: LedgerWorld, userName: string, tripName: string) {
  const user = await this.user(userName);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("DELETE", `/trips/${tripRef(this, tripName).id}/settlement`, { cookie: user.cookie });
});

When("{string} 退出旅行 {string}", async function (this: LedgerWorld, userName: string, tripName: string) {
  const user = await this.user(userName);
  await snapshotUsers(this, [userName]);
  this.lastResponse = await apiRequest("POST", `/trips/${tripRef(this, tripName).id}/membership/leave`, { cookie: user.cookie, idempotencyKey: false });
});

When("{string} 刪除旅行 {string}", async function (this: LedgerWorld, userName: string, tripName: string) {
  const user = await this.user(userName);
  const trip = await readTrip(this, tripName);
  await snapshotUsers(this, [userName, ...(await tripUsers(this, tripName))]);
  this.lastResponse = await apiRequest("DELETE", `/trips/${trip.tripId}`, { cookie: user.cookie, ifMatch: trip.version });
});

When("{string} 把旅行 {string} 的 {string} 對應到自己的分類 {string}", async function (this: LedgerWorld, userName: string, tripName: string, tripCategory: string, categoryName: string) {
  await snapshotUsers(this, [userName]);
  this.lastResponse = await setMapping(this, userName, tripName, tripCategory, categoryName);
});

// ── Then ───────────────────────────────────────────────

Then("旅行 {string} 的內容如下：", async function (this: LedgerWorld, tripName: string, table: DataTable) {
  const trip = await readTrip(this, tripName);
  for (const row of table.hashes()) {
    const actual = ({
      名稱: trip.name,
      開始日期: trip.startDate,
      結束日期: trip.endDate,
      外幣: trip.currency,
      同行: trip.companion.name,
      邀請狀態: trip.companion.membership,
    } as Record<string, string>)[row["欄位"]];
    const expected = row["欄位"] === "邀請狀態" ? MEMBERSHIP[row["值"]] : row["值"];
    assert.equal(actual, expected, `旅行「${tripName}」的${row["欄位"]}不符：${JSON.stringify(trip)}`);
  }
});

Then("{string} 的旅行有 {string}", async function (this: LedgerWorld, userName: string, tripName: string) {
  const user = await this.user(userName);
  const response = await apiRequest("GET", "/trips", { cookie: user.cookie });
  assert.equal(response.status, 200);
  assert.ok(response.body.trips.some((trip: { tripId: string }) => trip.tripId === tripRef(this, tripName).id), `「${userName}」的旅行沒有「${tripName}」`);
});

Then("旅行 {string} 的邀請狀態為 {string}", async function (this: LedgerWorld, tripName: string, status: string) {
  const trip = await readTrip(this, tripName);
  assert.equal(trip.companion.membership, MEMBERSHIP[status], `旅行「${tripName}」的邀請狀態不符`);
  const rows = await query<{ status: string }>(`SELECT status::text AS status FROM trip_members WHERE trip_id = $1`, [trip.tripId]);
  assert.equal(rows[0]?.status ?? "none", MEMBERSHIP[status], "trip_members 權威狀態不符");
});

async function listOf(world: LedgerWorld, userName: string) {
  const user = await world.user(userName);
  const response = await apiRequest("GET", "/trips", { cookie: user.cookie });
  assert.equal(response.status, 200);
  return response.body as { trips: { name: string }[]; invitations: { name: string }[] };
}

Then("{string} 的旅行邀請有 {string}", async function (this: LedgerWorld, userName: string, tripName: string) {
  const list = await listOf(this, userName);
  assert.ok(list.invitations.some((item) => item.name === tripName), `「${userName}」的邀請沒有「${tripName}」：${JSON.stringify(list)}`);
});

Then("{string} 的旅行沒有 {string}", async function (this: LedgerWorld, userName: string, tripName: string) {
  const list = await listOf(this, userName);
  assert.ok(![...list.trips, ...list.invitations].some((item) => item.name === tripName), `「${userName}」的旅行仍有「${tripName}」`);
  const user = await this.user(userName);
  const response = await apiRequest("GET", `/trips/${tripRef(this, tripName).id}`, { cookie: user.cookie });
  assert.equal(response.status, 404);
});

Then("{string} 沒有任何旅行", async function (this: LedgerWorld, userName: string) {
  const list = await listOf(this, userName);
  assert.deepEqual(list.trips, []);
  const user = await this.user(userName);
  assert.deepEqual(await query(`SELECT 1 FROM trips WHERE owner_ledger_id = $1`, [user.ledgerId]), []);
});

Then("{string} 的帳本有對象 {string}", async function (this: LedgerWorld, userName: string, name: string) {
  const user = await this.user(userName);
  const response = await apiRequest("GET", "/counterparties", { cookie: user.cookie });
  assert.equal(response.status, 200);
  const items: { name: string }[] = response.body.items ?? response.body.counterparties ?? response.body;
  assert.ok(items.some((item) => item.name === name), `「${userName}」沒有對象「${name}」：${JSON.stringify(response.body)}`);
});

Then("{string} 在旅行 {string} 的分類對應如下：", async function (this: LedgerWorld, userName: string, tripName: string, table: DataTable) {
  const trip = await readTrip(this, tripName, userName);
  const actual = Object.fromEntries(trip.myCategoryMapping.map((item: { tripCategory: string; category: { name: string } }) => [CATEGORY_NAME[item.tripCategory], item.category.name]));
  const expected = Object.fromEntries(table.hashes().map((row) => [row["旅行分類"], row["帳本分類"]]));
  assert.deepEqual(actual, expected);
});

Then("看到的內容與 {string} 自己看到的旅行 {string} 相同", async function (this: LedgerWorld, userName: string, tripName: string) {
  const response = this.lastResponse;
  assert.equal(response?.status, 200, `查看旅行失敗：${JSON.stringify(response?.body)}`);
  const own = await readTrip(this, tripName, userName);
  const strip = (trip: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(trip).filter(([key]) => !["myCategoryMapping", "viewerRole"].includes(key)));
  assert.deepEqual(strip(response!.body), strip(own));
});

Then("旅行 {string} 沒有任何支出", async function (this: LedgerWorld, tripName: string) {
  const trip = await readTrip(this, tripName);
  assert.deepEqual(trip.expenses, []);
  assert.deepEqual(await query(`SELECT 1 FROM trip_expenses WHERE trip_id = $1`, [trip.tripId]), []);
  for (const name of await tripUsers(this, tripName)) {
    const before = snapshots(this)[name];
    if (!before) continue;
    const after = await takeSnapshot((await this.user(name)).ledgerId);
    assert.deepEqual(after.transactions, before.transactions, `「${name}」帳本不應有新紀錄`);
  }
});

Then("旅行 {string} 中 {string} 的台幣金額為 {amount}", async function (this: LedgerWorld, tripName: string, title: string, amount: number) {
  const expense = await findExpense(this, tripName, title);
  assert.equal(expense.twdAmount, amount);
});

Then("旅行 {string} 的現金匯率為 {float}", async function (this: LedgerWorld, tripName: string, rate: number) {
  const trip = await readTrip(this, tripName);
  assert.equal(trip.summary.cash.rate, rate.toFixed(4));
});

async function detailOf(world: LedgerWorld, userName: string, title: string) {
  const rows = await transactionIn(world, userName, title);
  assert.equal(rows.length, 1, `「${userName}」帳本中名為「${title}」的收支應恰有一筆，實際 ${rows.length} 筆`);
  const user = await world.user(userName);
  const response = await apiRequest("GET", `/transactions/${rows[0].transaction_id}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `讀取明細失敗：${JSON.stringify(response.body)}`);
  return response.body.transaction ?? response.body;
}

Then("{string} 帳本中 {string} 的明細如下：", async function (this: LedgerWorld, userName: string, title: string, table: DataTable) {
  const detail = await detailOf(this, userName, title);
  for (const row of table.hashes()) {
    const field = row["欄位"], value = row["值"];
    let actual: unknown;
    if (field.startsWith("代墊 ")) {
      const name = field.slice("代墊 ".length);
      actual = detail.shares.find((share: { counterparty: { name: string } }) => share.counterparty.name === name)?.amount;
    } else {
      actual = ({
        種類: KIND_LABEL[detail.kind],
        金額: detail.amount,
        付款合計: detail.paymentTotal,
        自己分攤: detail.kind === "split_payment" ? detail.amount : undefined,
        付款來源: detail.paymentSource?.name,
        分類: detail.category?.name,
        旅行: detail.trip?.name ?? "無",
        商家: detail.merchant ?? "無",
      } as Record<string, unknown>)[field];
    }
    const numeric = /^-?[\d,]+$/.test(value) && field !== "旅行";
    assert.deepEqual(actual, numeric ? parseAmount(value) : value, `「${userName}」帳本中「${title}」的${field}不符：${JSON.stringify(detail)}`);
  }
});

Then("{string} 帳本中沒有 {string}", async function (this: LedgerWorld, userName: string, title: string) {
  assert.deepEqual(await transactionIn(this, userName, title), [], `「${userName}」帳本不應有「${title}」`);
  const user = await this.user(userName);
  const response = await apiRequest("GET", "/records", { cookie: user.cookie, query: { q: title, month: "2026-11", limit: 100 } });
  assert.equal(response.status, 200);
  const items: { transaction?: { title?: string } | null }[] = response.body.items ?? [];
  assert.ok(!items.some((item) => item.transaction?.title === title), `GET /records 仍有「${title}」`);
});

async function debtsWith(world: LedgerWorld, userName: string, counterpartyName: string) {
  const user = await world.user(userName);
  return query<{ debt_id: string; direction: string; original_amount: number; settled: number; offset: number }>(
    `SELECT d.debt_id, d.direction::text AS direction, d.original_amount,
            COALESCE((SELECT SUM(s.amount) FROM settlements s WHERE s.debt_id = d.debt_id), 0)::int AS settled,
            COALESCE((SELECT SUM(a.offset_amount) FROM refund_allocations a WHERE a.debt_id = d.debt_id), 0)::int AS offset
       FROM debts d JOIN counterparties c ON c.counterparty_id = d.counterparty_id
      WHERE d.ledger_id = $1 AND c.name = $2
      ORDER BY d.occurred_on, d.created_at`,
    [user.ledgerId, counterpartyName],
  );
}

Then("{string} 帳本中 {string} 的往來如下：", async function (this: LedgerWorld, userName: string, counterpartyName: string, table: DataTable) {
  const actual = await debtsWith(this, userName, counterpartyName);
  const expected = table.hashes();
  assert.equal(actual.length, expected.length, `「${userName}」帳本中「${counterpartyName}」的往來筆數不符：${JSON.stringify(actual)}`);
  expected.forEach((row, index) => {
    const debt = actual[index];
    const remaining = Math.max(0, debt.original_amount - debt.settled - debt.offset);
    assert.equal(debt.direction, DIRECTION[row["方向"]], `第 ${index + 1} 列方向不符：${JSON.stringify(actual)}`);
    assert.equal(debt.original_amount, parseAmount(row["原始金額"]), `第 ${index + 1} 列原始金額不符`);
    assert.equal(remaining, parseAmount(row["剩餘"]), `第 ${index + 1} 列剩餘不符`);
    if (blankToUndefined(row["已結清"])) assert.equal(debt.settled, parseAmount(row["已結清"]), `第 ${index + 1} 列已結清不符`);
    if (blankToUndefined(row["狀態"])) assert.equal(remaining === 0 ? "已結清" : "未結清", row["狀態"], `第 ${index + 1} 列狀態不符`);
  });
  // 再讀確認：往來款看得到同一組往來。
  const user = await this.user(userName);
  const response = await apiRequest("GET", "/debts", { cookie: user.cookie, query: { status: "all" } });
  assert.equal(response.status, 200);
  const listed = new Set([...(response.body?.receivable?.items ?? []), ...(response.body?.payable?.items ?? [])].map((item: { debtId: string }) => item.debtId));
  for (const debt of actual) assert.ok(listed.has(debt.debt_id), `GET /debts 沒有列出往來 ${debt.debt_id}`);
});

Then("{string} 帳本中 {string} 沒有任何往來", async function (this: LedgerWorld, userName: string, counterpartyName: string) {
  assert.deepEqual(await debtsWith(this, userName, counterpartyName), []);
});

Then("{string} 的帳本內容與操作前相同", async function (this: LedgerWorld, userName: string) {
  const before = snapshots(this)[userName];
  assert.ok(before, `沒有「${userName}」的操作前快照`);
  const after = await takeSnapshot((await this.user(userName)).ledgerId);
  assert.deepEqual(changedTables(before, after), [], `「${userName}」的帳本內容與操作前不同`);
});

Then("旅行 {string} 的統計如下：", async function (this: LedgerWorld, tripName: string, table: DataTable) {
  const ref = tripRef(this, tripName);
  const { summary } = await readTrip(this, tripName);
  for (const row of table.hashes()) {
    const item = row["項目"];
    const actual = item === "台幣合計" ? summary.totals.twd
      : item === "外幣合計" ? Number(summary.totals.foreign)
      : item === `${ref.owner}負擔` ? summary.shares.owner
      : item === `${ref.companion}負擔` ? summary.shares.companion
      : undefined;
    assert.equal(actual, Number(amountText(row["金額"])), `統計「${item}」不符：${JSON.stringify(summary)}`);
  }
});

Then("旅行 {string} 的分類統計如下：", async function (this: LedgerWorld, tripName: string, table: DataTable) {
  const { summary } = await readTrip(this, tripName);
  const actual = Object.fromEntries(summary.byCategory.map((item: { tripCategory: string; twd: number }) => [CATEGORY_NAME[item.tripCategory], item.twd]));
  const expected = Object.fromEntries(table.hashes().map((row) => [row["分類"], parseAmount(row["台幣"])]));
  assert.deepEqual(actual, expected);
  const amounts = summary.byCategory.map((item: { twd: number }) => item.twd);
  assert.deepEqual(amounts, [...amounts].sort((a: number, b: number) => b - a), "分類統計應依台幣由大到小");
});

Then("旅行 {string} 的每日統計如下：", async function (this: LedgerWorld, tripName: string, table: DataTable) {
  const { summary } = await readTrip(this, tripName);
  const expected = table.hashes().map((row) => ({ date: row["日期"] === "出發前" ? null : row["日期"], twd: parseAmount(row["台幣"]) }));
  assert.deepEqual(summary.byDay, expected);
});

Then("旅行 {string} 的現金如下：", async function (this: LedgerWorld, tripName: string, table: DataTable) {
  const { summary } = await readTrip(this, tripName);
  const cash = summary.cash;
  const fields: Record<string, number> = {
    換到外幣: Number(cash.exchangedForeign),
    付出台幣: cash.exchangedTwd,
    已花外幣: Number(cash.spentForeign),
    剩下外幣: Number(cash.remainingForeign),
  };
  for (const row of table.hashes()) assert.equal(fields[row["項目"]], Number(amountText(row["金額"])), `現金「${row["項目"]}」不符：${JSON.stringify(cash)}`);
});

Then("旅行 {string} 的結算為 {string} 要給 {string} {amount}", async function (this: LedgerWorld, tripName: string, from: string, to: string, amount: number) {
  const ref = tripRef(this, tripName);
  const response = this.lastResponse?.status === 200 && this.lastResponse.body?.tripId === ref.id ? this.lastResponse.body : await readTrip(this, tripName);
  assert.deepEqual(response.summary.balance, { from: party(ref, from), to: party(ref, to), amount });
});

Then("旅行 {string} 的狀態為 {string}，結清日期 {date}", async function (this: LedgerWorld, tripName: string, status: string, date: string) {
  assert.equal(status, "已結清");
  const trip = await readTrip(this, tripName);
  assert.equal(trip.settledOn, date);
});

Then("旅行 {string} 的狀態為 {string}", async function (this: LedgerWorld, tripName: string, status: string) {
  assert.equal(status, "未結清");
  const trip = await readTrip(this, tripName);
  assert.equal(trip.settledOn, null);
});
