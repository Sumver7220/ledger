// 權威 DSL：specs/truth/features/backend/設定/dsl.md「顯示順序」
import assert from "node:assert/strict";
import { Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { parseList } from "../../shared/parse";
import { query } from "../../shared/db";

type SettingsCategory = { categoryId: string; name: string; kind: string; parentCategoryId: string | null; archived: boolean };
type SettingsBody = { categories: SettingsCategory[]; paymentSources: Array<{ paymentSourceId: string; name: string; archived: boolean }>; paymentMethodOrder: string[] };

const METHOD_VALUES: Record<string, string> = { 現金: "cash", 信用卡: "credit_card", "LINE Pay": "line_pay", 銀行轉帳: "bank_transfer", 其他: "other" };

async function readSettings(cookie: string): Promise<SettingsBody> {
  const response = await apiRequest("GET", "/settings", { cookie });
  assert.equal(response.status, 200, `GET /settings 失敗（${response.status}）：${JSON.stringify(response.body)}`);
  return response.body as SettingsBody;
}

/** 使用中的支出分類，依「大類後面接它的子類別」的順序寫成「餐飲」「餐飲 › 早餐」。 */
function expenseLabels(settings: SettingsBody) {
  const active = settings.categories.filter((item) => item.kind === "expense" && !item.archived);
  return active.filter((item) => !item.parentCategoryId).flatMap((parent) => [
    { id: parent.categoryId, label: parent.name },
    ...active.filter((child) => child.parentCategoryId === parent.categoryId).map((child) => ({ id: child.categoryId, label: `${parent.name} › ${child.name}` })),
  ]);
}

async function saveOrder(world: LedgerWorld, userName: string, list: string, ids: string[]) {
  const user = await world.user(userName);
  world.beforeSnapshot = await takeSnapshot(user.ledgerId);
  world.lastResponse = await apiRequest("PUT", "/settings/order", { cookie: user.cookie, body: { list, ids } });
}

When("{string} 把支出分類排成 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const labels = expenseLabels(await readSettings(user.cookie));
  const ids = parseList(listText).map((label) => {
    const found = labels.find((item) => item.label === label);
    assert.ok(found, `找不到使用中的支出分類「${label}」`);
    return found.id;
  });
  await saveOrder(this, userName, "expense_categories", ids);
});

When("{string} 把付款來源排成 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const sources = (await readSettings(user.cookie)).paymentSources.filter((item) => !item.archived);
  const ids = parseList(listText).map((name) => {
    const found = sources.find((item) => item.name === name);
    assert.ok(found, `找不到使用中的付款來源「${name}」`);
    return found.paymentSourceId;
  });
  await saveOrder(this, userName, "payment_sources", ids);
  assert.equal(this.lastResponse?.status, 200, `排付款來源失敗：${JSON.stringify(this.lastResponse?.body)}`);
});

When("{string} 把付款方式排成 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const ids = parseList(listText).map((label) => {
    assert.ok(METHOD_VALUES[label], `不認得付款方式「${label}」`);
    return METHOD_VALUES[label];
  });
  await saveOrder(this, userName, "payment_methods", ids);
  assert.equal(this.lastResponse?.status, 200, `排付款方式失敗：${JSON.stringify(this.lastResponse?.body)}`);
});

Then("{string} 設定中的支出分類依序為 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const expected = parseList(listText);
  const labels = expenseLabels(await readSettings(user.cookie));
  assert.deepEqual(labels.map((item) => item.label), expected, "GET /settings 的支出分類順序不符");
  // 權威狀態：同一層內 sort_order 依清單遞增。
  const stored = await query<{ category_id: string; parent_category_id: string | null; sort_order: number }>(
    `SELECT category_id, parent_category_id, sort_order FROM categories WHERE ledger_id = $1 AND kind = 'expense' AND archived_at IS NULL`,
    [user.ledgerId],
  );
  const position = new Map(labels.map((item, index) => [item.id, index]));
  for (const a of stored) for (const b of stored) {
    if (a.parent_category_id !== b.parent_category_id || position.get(a.category_id)! >= position.get(b.category_id)!) continue;
    assert.ok(a.sort_order <= b.sort_order, "categories.sort_order 與畫面順序不一致");
  }
});

Then("{string} 設定中的付款來源依序為 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const sources = (await readSettings(user.cookie)).paymentSources.filter((item) => !item.archived);
  assert.deepEqual(sources.map((item) => item.name), parseList(listText), "GET /settings 的付款來源順序不符");
});

Then("{string} 設定中的付款方式依序為 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const expected = parseList(listText).map((label) => METHOD_VALUES[label]);
  assert.deepEqual((await readSettings(user.cookie)).paymentMethodOrder, expected, "GET /settings 的付款方式順序不符");
  const [stored] = await query<{ payment_method_order: string }>(
    `SELECT payment_method_order::text[] AS payment_method_order FROM ledgers WHERE ledger_id = $1`,
    [user.ledgerId],
  );
  assert.deepEqual(stored.payment_method_order, expected, "ledgers.payment_method_order 不符");
});

Then("記帳選單的支出分類依序為 {string}", function (this: LedgerWorld, listText: string) {
  const response = this.lastResponse;
  assert.equal(response?.status, 200, `讀取記帳選單失敗：${JSON.stringify(response?.body)}`);
  const menu: { groups: string[]; subcategories: Record<string, string[]> } = response!.body.categoryMenus.expense;
  const flattened = menu.groups.flatMap((group) => [group, ...(menu.subcategories[group] ?? []).slice(1)]);
  assert.deepEqual(flattened, parseList(listText), `記帳選單的支出分類順序不符：${JSON.stringify(menu)}`);
});

Then("記帳選單的付款來源依序為 {string}", function (this: LedgerWorld, listText: string) {
  const response = this.lastResponse;
  assert.equal(response?.status, 200, `讀取記帳選單失敗：${JSON.stringify(response?.body)}`);
  assert.deepEqual(response!.body.paymentSources, parseList(listText), "記帳選單的付款來源順序不符");
});
