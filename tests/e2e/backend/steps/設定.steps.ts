// 權威 DSL：specs/truth/features/backend/設定/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { parseList } from "../../shared/parse";
import { query } from "../../shared/db";

// T047 `"{使用者}" 的支出分類為 "{分類清單}"`
// 依序 POST /categories 建立支出分類；權威狀態：categories 恰有這些未封存支出分類。
Given("{string} 的支出分類為 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const names = parseList(listText);

  for (const name of names) {
    const [existing] = await query<{ category_id: string; version: number }>(
      `SELECT category_id, version FROM categories
       WHERE ledger_id = $1 AND kind = 'expense' AND name = $2 AND archived_at IS NULL
       ORDER BY created_at LIMIT 1`,
      [user.ledgerId, name],
    );
    if (existing) {
      this.categories[name] = { id: existing.category_id, version: existing.version };
      continue;
    }
    const response = await apiRequest("POST", "/categories", {
      cookie: user.cookie,
      body: { name, kind: "expense" },
    });
    assert.equal(response.status, 201, `建立支出分類「${name}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const categoryId: string | undefined = response.body?.categoryId;
    assert.ok(categoryId, `建立支出分類「${name}」回應缺少 categoryId：${JSON.stringify(response.body)}`);
    const [stored] = await query<{ category_id: string; name: string; version: number }>(
      `SELECT category_id, name, version FROM categories
       WHERE category_id = $1 AND ledger_id = $2 AND kind = 'expense' AND archived_at IS NULL`,
      [categoryId, user.ledgerId],
    );
    assert.ok(stored, `支出分類「${name}」未寫入 categories`);
    assert.equal(stored.name, name, `支出分類「${name}」的權威狀態名稱不符`);
    this.categories[name] = { id: stored.category_id, version: stored.version };
  }

  const stored = await query<{ category_id: string; name: string; version: number }>(
    `SELECT category_id, name, version FROM categories
     WHERE ledger_id = $1 AND kind = 'expense' AND archived_at IS NULL ORDER BY created_at`,
    [user.ledgerId],
  );
  assert.deepEqual(
    stored.map((row) => row.name).sort(),
    [...names].sort(),
    `「${userName}」未封存的支出分類應恰為「${names.join("、")}」`,
  );
  for (const row of stored) this.categories[row.name] = { id: row.category_id, version: row.version };
});

// T051 `"{使用者}" 的付款來源為 "{付款來源清單}"`
// 依序呼叫 POST /payment-sources；名稱含「現金」者為 cash，其他為 credit_card。
// 權威狀態：payment_sources 恰有清單中的付款來源，並回寫其識別與版本。
Given("{string} 的付款來源為 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const names = parseList(listText);

  for (const name of names) {
    const [existing] = await query<{ payment_source_id: string; version: number }>(
      `SELECT payment_source_id, version FROM payment_sources
       WHERE ledger_id = $1 AND name = $2 AND archived_at IS NULL
       ORDER BY created_at LIMIT 1`,
      [user.ledgerId, name],
    );
    if (existing) {
      this.paymentSources[name] = { id: existing.payment_source_id, version: existing.version };
      continue;
    }
    const sourceType = name.includes("現金") ? "cash" : "credit_card";
    const response = await apiRequest("POST", "/payment-sources", {
      cookie: user.cookie,
      body: { name, sourceType },
    });
    assert.equal(response.status, 201, `建立付款來源「${name}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const paymentSourceId: string | undefined = response.body?.paymentSourceId;
    assert.ok(paymentSourceId, `建立付款來源「${name}」回應缺少 paymentSourceId：${JSON.stringify(response.body)}`);

    const [stored] = await query<{ payment_source_id: string; name: string; source_type: string; version: number }>(
      `SELECT payment_source_id, name, source_type::text AS source_type, version
       FROM payment_sources WHERE payment_source_id = $1 AND ledger_id = $2`,
      [paymentSourceId, user.ledgerId],
    );
    assert.ok(stored, `付款來源「${name}」未寫入 payment_sources`);
    assert.deepEqual(
      { name: stored.name, sourceType: stored.source_type },
      { name, sourceType },
      `付款來源「${name}」的權威狀態不符`,
    );
    this.paymentSources[name] = { id: stored.payment_source_id, version: stored.version };
  }

  const stored = await query<{ payment_source_id: string; name: string; source_type: string; version: number }>(
    `SELECT payment_source_id, name, source_type::text AS source_type, version
     FROM payment_sources WHERE ledger_id = $1 ORDER BY created_at`,
    [user.ledgerId],
  );
  assert.deepEqual(
    stored.map((row) => row.name).sort(),
    [...names].sort(),
    `「${userName}」的付款來源應恰為「${names.join("、")}」`,
  );
  for (const row of stored) this.paymentSources[row.name] = { id: row.payment_source_id, version: row.version };
});
import { ensureCategory, ensurePaymentSource } from "../../shared/reference-data";

// T063 `"{使用者}" 查看設定`
// 送出前取操作前快照（共通約定），呼叫 GET /settings，回應回寫 world.lastResponse。
When("{string} 查看設定", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", "/settings", { cookie: user.cookie });
});

// T050 `"{使用者}" 有支出分類 "{分類}" 與付款來源 "{付款來源}"`
// 重用或建立支出分類，並呼叫 POST /payment-sources（預設類型信用卡）；權威狀態：兩者存在（分類未封存）。
// 回寫 world.categories[分類]、world.paymentSources[付款來源]，供後續句以名稱指稱。
Given(
  "{string} 有支出分類 {string} 與付款來源 {string}",
  async function (this: LedgerWorld, userName: string, categoryName: string, sourceName: string) {
    const user = await this.user(userName);

    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");

    const source = await apiRequest("POST", "/payment-sources", {
      cookie: user.cookie,
      body: { name: sourceName, sourceType: "credit_card" },
    });
    assert.equal(source.status, 201, `建立付款來源「${sourceName}」失敗（${source.status}）：${JSON.stringify(source.body)}`);
    const paymentSourceId: string = source.body.paymentSourceId;

    const [storedCategory] = await query<{ name: string; kind: string; archived: boolean; version: number }>(
      `SELECT name, kind::text AS kind, archived_at IS NOT NULL AS archived, version FROM categories WHERE category_id = $1 AND ledger_id = $2`,
      [categoryId, user.ledgerId],
    );
    assert.ok(storedCategory, `資料庫找不到支出分類「${categoryName}」`);
    assert.deepEqual(
      { name: storedCategory.name, kind: storedCategory.kind, archived: storedCategory.archived },
      { name: categoryName, kind: "expense", archived: false },
      `支出分類「${categoryName}」的權威狀態不符`,
    );

    const [storedSource] = await query<{ name: string; source_type: string; version: number }>(
      `SELECT name, source_type::text AS source_type, version FROM payment_sources WHERE payment_source_id = $1 AND ledger_id = $2`,
      [paymentSourceId, user.ledgerId],
    );
    assert.ok(storedSource, `資料庫找不到付款來源「${sourceName}」`);
    assert.deepEqual(
      { name: storedSource.name, sourceType: storedSource.source_type },
      { name: sourceName, sourceType: "credit_card" },
      `付款來源「${sourceName}」的權威狀態不符`,
    );

    this.categories[categoryName] = { id: categoryId, version: storedCategory.version };
    this.paymentSources[sourceName] = { id: paymentSourceId, version: storedSource.version };
  },
);

// T065 `新增支出時可選的分類為 "{分類清單}"`
// 再讀 GET /settings 與 categories，確認未封存支出分類恰為清單；再以已封存分類試送 POST /transactions，
// 必須收到 CATEGORY_UNAVAILABLE，且操作前後帳本快照相同。
Then("新增支出時可選的分類為 {string}", async function (this: LedgerWorld, listText: string) {
  const user = await this.user();
  const expected = [...parseList(listText)].sort();

  const settings = await apiRequest("GET", "/settings", { cookie: user.cookie });
  assert.equal(settings.status, 200, `GET /settings 失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
  const categories: Array<{ name: string; kind: string; archived: boolean }> = settings.body?.categories ?? [];
  const selectable = categories
    .filter((category) => category.kind === "expense" && !category.archived)
    .map((category) => category.name)
    .sort();
  assert.deepEqual(selectable, expected, "GET /settings 中可選支出分類與預期不符");

  const stored = await query<{ name: string }>(
    `SELECT name FROM categories WHERE ledger_id = $1 AND kind = 'expense' AND archived_at IS NULL`,
    [user.ledgerId],
  );
  assert.deepEqual(stored.map((row) => row.name).sort(), expected, "categories 中未封存支出分類與預期不符");

  const [archived] = await query<{ category_id: string; name: string }>(
    `SELECT category_id, name FROM categories
     WHERE ledger_id = $1 AND kind = 'expense' AND archived_at IS NOT NULL
     ORDER BY created_at LIMIT 1`,
    [user.ledgerId],
  );
  // 封存的分類都恢復了的時候，沒有可以驗證「不可用」的對象。
  if (!archived) return;

  const paymentSourceId = await ensurePaymentSource(user.ledgerId, "現金");
  const before = await takeSnapshot(user.ledgerId);
  const response = await apiRequest("POST", "/transactions", {
    cookie: user.cookie,
    body: {
      kind: "expense",
      amount: 1,
      title: "封存分類不可用驗證",
      transactionDate: "2026-10-12",
      categoryId: archived.category_id,
      paymentMethod: "cash",
      paymentSourceId,
    },
  });
  assert.equal(response.status, 422, `封存分類建立支出應被拒絕（${response.status}）：${JSON.stringify(response.body)}`);
  assert.equal(response.body?.error?.code, "CATEGORY_UNAVAILABLE", `拒絕原因應為 CATEGORY_UNAVAILABLE：${JSON.stringify(response.body)}`);
  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(after, before, "使用已封存分類建立支出遭拒後，帳本內容應保持不變");
});

// T057 `"{使用者}" 重新命名一個不存在的分類`
// 送出前取操作前快照；以隨機 UUID 呼叫 PATCH /categories/{categoryId}，新名稱「飲食」；回應回寫 world.lastResponse。
// 目標不存在、沒有目前版本，If-Match 帶 1，避免以 428 缺少版本蓋過「分類不存在」。
When("{string} 重新命名一個不存在的分類", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("PATCH", `/categories/${randomUUID()}`, {
    cookie: user.cookie,
    body: { name: "飲食" },
    ifMatch: 1,
  });
});

// T058 `"{使用者}" 封存支出分類 "{分類}"`
// 送出前取操作前快照，使用分類目前版本呼叫 POST /categories/{categoryId}/archive；回應回寫 world.lastResponse。
// 成功時確認 archived_at 已設定且既有交易關聯不變；失敗時確認分類與關聯皆不變。
When("{string} 封存支出分類 {string}", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);
  const [before] = await query<{
    category_id: string;
    version: number;
    archived: boolean;
  }>(
    `SELECT category_id, version, archived_at IS NOT NULL AS archived
     FROM categories WHERE ledger_id = $1 AND name = $2 AND kind = 'expense'
     ORDER BY created_at LIMIT 1`,
    [user.ledgerId, categoryName],
  );
  assert.ok(before, `找不到支出分類「${categoryName}」`);
  const beforeLinks = await query<{ transaction_id: string }>(
    `SELECT transaction_id FROM transactions WHERE ledger_id = $1 AND category_id = $2 ORDER BY transaction_id`,
    [user.ledgerId, before.category_id],
  );

  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("POST", `/categories/${before.category_id}/archive`, {
    cookie: user.cookie,
    ifMatch: before.version,
  });

  const [after] = await query<{ version: number; archived: boolean }>(
    `SELECT version, archived_at IS NOT NULL AS archived
     FROM categories WHERE ledger_id = $1 AND category_id = $2`,
    [user.ledgerId, before.category_id],
  );
  const afterLinks = await query<{ transaction_id: string }>(
    `SELECT transaction_id FROM transactions WHERE ledger_id = $1 AND category_id = $2 ORDER BY transaction_id`,
    [user.ledgerId, before.category_id],
  );

  assert.ok(after, `封存後找不到支出分類「${categoryName}」`);
  assert.deepEqual(afterLinks, beforeLinks, `封存支出分類「${categoryName}」不應改變既有交易關聯`);
  if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
    assert.equal(after.archived, true, `封存支出分類「${categoryName}」後 archived_at 應有值`);
    this.categories[categoryName] = { id: before.category_id, version: after.version };
  } else {
    assert.equal(after.archived, before.archived, `封存支出分類「${categoryName}」失敗時封存狀態不應改變`);
    assert.equal(after.version, before.version, `封存支出分類「${categoryName}」失敗時版本不應改變`);
  }
});

// T061 `"{使用者}" 修改一個不存在的付款來源`
// 送出前取操作前快照；以隨機 UUID 呼叫 PATCH /payment-sources/{paymentSourceId}；回應回寫 world.lastResponse。
// UpdatePaymentSourceRequest 至少要一個欄位，帶合法新名稱「新付款來源」；目標不存在、沒有目前版本，If-Match 帶 1，
// 避免以 422／428 蓋過「付款來源不存在」。
When("{string} 修改一個不存在的付款來源", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("PATCH", `/payment-sources/${randomUUID()}`, {
    cookie: user.cookie,
    body: { name: "新付款來源" },
    ifMatch: 1,
  });
});

// T048 `"{使用者}" 有支出分類 "{分類}"`
// 重用或建立支出分類；權威狀態：分類存在且未封存；回寫 world.categories[分類]（供後續 When 以名稱指稱）。
Given("{string} 有支出分類 {string}", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);
  const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");

  const [stored] = await query<{ name: string; kind: string; archived: boolean; version: number }>(
    `SELECT name, kind::text AS kind, archived_at IS NOT NULL AS archived, version FROM categories WHERE category_id = $1 AND ledger_id = $2`,
    [categoryId, user.ledgerId],
  );
  assert.ok(stored, `資料庫找不到支出分類「${categoryName}」`);
  assert.deepEqual(
    { name: stored.name, kind: stored.kind, archived: stored.archived },
    { name: categoryName, kind: "expense", archived: false },
    `支出分類「${categoryName}」的權威狀態不符`,
  );

  this.categories[categoryName] = { id: categoryId, version: stored.version };
});

// T049 `"{使用者}" 有付款來源 "{付款來源}"`
// POST /payment-sources（預設類型：信用卡）；權威狀態：payment_sources 有該付款來源；回寫 world.paymentSources[付款來源]（供後續 When 以名稱指稱）。
Given("{string} 有付款來源 {string}", async function (this: LedgerWorld, userName: string, sourceName: string) {
  const user = await this.user(userName);
  const response = await apiRequest("POST", "/payment-sources", {
    cookie: user.cookie,
    body: { name: sourceName, sourceType: "credit_card" },
  });
  assert.equal(response.status, 201, `建立付款來源「${sourceName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const paymentSourceId: string = response.body.paymentSourceId;

  const [stored] = await query<{ name: string; source_type: string; version: number }>(
    `SELECT name, source_type::text AS source_type, version FROM payment_sources WHERE payment_source_id = $1 AND ledger_id = $2`,
    [paymentSourceId, user.ledgerId],
  );
  assert.ok(stored, `資料庫找不到付款來源「${sourceName}」`);
  assert.deepEqual(
    { name: stored.name, sourceType: stored.source_type },
    { name: sourceName, sourceType: "credit_card" },
    `付款來源「${sourceName}」的權威狀態不符`,
  );

  this.paymentSources[sourceName] = { id: paymentSourceId, version: stored.version };
});

// T064 `"{使用者}" 的支出分類現在是 "{分類清單}"`
// 再讀確認：GET /settings 中未封存的支出分類恰為清單；權威狀態：categories 未封存的支出分類與清單一致（不比順序）。
Then("{string} 的支出分類現在是 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const expected = [...parseList(listText)].sort();

  const response = await apiRequest("GET", "/settings", { cookie: user.cookie });
  assert.equal(response.status, 200, `GET /settings 失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const categories: Array<{ name: string; kind: string; archived: boolean }> = response.body?.categories ?? [];
  const fromSettings = categories
    .filter((category) => category.kind === "expense" && !category.archived)
    .map((category) => category.name)
    .sort();
  assert.deepEqual(fromSettings, expected, "GET /settings 中未封存的支出分類與預期不符");

  const stored = await query<{ name: string }>(
    `SELECT name FROM categories WHERE ledger_id = $1 AND kind = 'expense' AND archived_at IS NULL`,
    [user.ledgerId],
  );
  assert.deepEqual(stored.map((row) => row.name).sort(), expected, "categories 中未封存的支出分類與預期不符");
});

// T066 `"{使用者}" 的付款來源現在是 "{付款來源清單}"`
// 再讀確認：GET /settings 的付款來源恰為清單；權威狀態：payment_sources 一致（不比順序）。
Then("{string} 的付款來源現在是 {string}", async function (this: LedgerWorld, userName: string, listText: string) {
  const user = await this.user(userName);
  const expected = [...parseList(listText)].sort();

  const response = await apiRequest("GET", "/settings", { cookie: user.cookie });
  assert.equal(response.status, 200, `GET /settings 失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const paymentSources: Array<{ name: string }> = response.body?.paymentSources ?? [];
  assert.deepEqual(
    paymentSources.map((source) => source.name).sort(),
    expected,
    "GET /settings 中的付款來源與預期不符",
  );

  const stored = await query<{ name: string }>(
    `SELECT name FROM payment_sources WHERE ledger_id = $1`,
    [user.ledgerId],
  );
  assert.deepEqual(stored.map((row) => row.name).sort(), expected, "payment_sources 權威狀態與預期不符");
});

// T059 `"{使用者}" 新增付款來源 "{付款來源}"，類型 "{類型}"`
// 送出前取操作前快照；呼叫 POST /payment-sources（不帶任何餘額欄位），回應回寫 world.lastResponse。
// 權威狀態落地：成功時 payment_sources 新增該名稱與類型的一列（回寫 world.paymentSources[付款來源]）；失敗時付款來源清單不變。
When(
  "{string} 新增付款來源 {string}，類型 {string}",
  async function (this: LedgerWorld, userName: string, sourceName: string, typeText: string) {
    const sourceTypeByText: Record<string, string> = {
      現金: "cash",
      信用卡: "credit_card",
      銀行帳戶: "bank_account",
      電子支付: "e_wallet",
      其他: "other",
    };
    const sourceType = sourceTypeByText[typeText.trim()];
    if (!sourceType) throw new Error(`無法辨識的付款來源類型：${typeText}`);

    const user = await this.user(userName);
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const response = await apiRequest("POST", "/payment-sources", {
      cookie: user.cookie,
      body: { name: sourceName, sourceType },
    });
    this.lastResponse = response;

    if (response.status >= 200 && response.status < 300) {
      const paymentSourceId: string = response.body?.paymentSourceId;
      assert.ok(paymentSourceId, `新增付款來源回應缺少 paymentSourceId：${JSON.stringify(response.body)}`);
      const [stored] = await query<{ name: string; source_type: string; archived: boolean; version: number }>(
        `SELECT name, source_type::text AS source_type, archived_at IS NOT NULL AS archived, version FROM payment_sources WHERE payment_source_id = $1 AND ledger_id = $2`,
        [paymentSourceId, user.ledgerId],
      );
      assert.ok(stored, `付款來源「${sourceName}」未寫入 payment_sources`);
      assert.deepEqual(
        { name: stored.name, sourceType: stored.source_type, archived: stored.archived },
        { name: sourceName, sourceType, archived: false },
        `付款來源「${sourceName}」的權威狀態不符`,
      );
      this.paymentSources[sourceName] = { id: paymentSourceId, version: stored.version };
    } else {
      const after = await query(`SELECT * FROM "payment_sources" WHERE ledger_id = $1::uuid ORDER BY 1`, [user.ledgerId]);
      assert.deepEqual(after, this.beforeSnapshot.payment_sources, "新增付款來源失敗時付款來源清單不應改變");
    }
  },
);

// T060 `"{使用者}" 把付款來源 "{付款來源}" 改名為 "{新名稱}"`
// 付款來源以名稱指稱（world.paymentSources 或依共通約定直接建立）；送出前取操作前快照，
// 帶目前版本呼叫 PATCH /payment-sources/{paymentSourceId}。權威狀態：名稱更新、識別不變；回寫 world.lastResponse。
When(
  "{string} 把付款來源 {string} 改名為 {string}",
  async function (this: LedgerWorld, userName: string, sourceName: string, newName: string) {
    const user = await this.user(userName);
    const paymentSourceId =
      this.paymentSources[sourceName]?.id ?? (await ensurePaymentSource(user.ledgerId, sourceName));

    type PaymentSourceRow = { payment_source_id: string; name: string; version: number };
    const readPaymentSource = async () => {
      const [row] = await query<PaymentSourceRow>(
        `SELECT payment_source_id, name, version FROM payment_sources WHERE payment_source_id = $1 AND ledger_id = $2`,
        [paymentSourceId, user.ledgerId],
      );
      return row;
    };
    const before = await readPaymentSource();
    assert.ok(before, `資料庫找不到付款來源「${sourceName}」`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const response = await apiRequest("PATCH", `/payment-sources/${paymentSourceId}`, {
      cookie: user.cookie,
      body: { name: newName },
      ifMatch: before.version,
    });
    this.lastResponse = response;

    const after = await readPaymentSource();
    assert.ok(after, `重新命名後資料庫找不到付款來源（${paymentSourceId}），識別不應改變`);
    if (response.status >= 200 && response.status < 300) {
      assert.equal(response.body?.paymentSourceId, paymentSourceId, `回應的付款來源識別與原來源不同：${JSON.stringify(response.body)}`);
      assert.deepEqual(
        { id: after.payment_source_id, name: after.name },
        { id: paymentSourceId, name: newName },
        `付款來源「${sourceName}」改名為「${newName}」後的權威狀態不符`,
      );
      delete this.paymentSources[sourceName];
      this.paymentSources[newName] = { id: paymentSourceId, version: after.version };
    } else {
      assert.deepEqual(after, before, `重新命名被拒絕（${response.status}），但付款來源「${sourceName}」已被改動`);
    }
  },
);

// T053 `"{使用者}" 把支出分類 "{分類}" 重新命名為 "{新名稱}"`
// 分類以名稱指稱（world.categories 或不存在時依共通約定直接寫入資料庫建立）；送出前取操作前快照，
// 帶目前版本呼叫 PATCH /categories/{categoryId}。權威狀態：成功時名稱更新、識別不變；失敗時該分類不變。回寫 world.lastResponse。
// 注意：本句的新名稱必須加引號，與 T055「重新命名為空白」（無引號）不會互相誤配。
When(
  "{string} 把支出分類 {string} 重新命名為 {string}",
  async function (this: LedgerWorld, userName: string, categoryName: string, newName: string) {
    const user = await this.user(userName);
    const categoryId = this.categories[categoryName]?.id ?? (await ensureCategory(user.ledgerId, categoryName, "expense"));

    type CategoryRow = { category_id: string; name: string; kind: string; archived: boolean; version: number };
    const readCategory = async () => {
      const [row] = await query<CategoryRow>(
        `SELECT category_id, name, kind::text AS kind, archived_at IS NOT NULL AS archived, version
         FROM categories WHERE category_id = $1 AND ledger_id = $2`,
        [categoryId, user.ledgerId],
      );
      return row;
    };
    const before = await readCategory();
    assert.ok(before, `資料庫找不到支出分類「${categoryName}」`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const response = await apiRequest("PATCH", `/categories/${categoryId}`, {
      cookie: user.cookie,
      body: { name: newName },
      ifMatch: before.version,
    });
    this.lastResponse = response;

    const after = await readCategory();
    assert.ok(after, `重新命名後資料庫找不到分類（${categoryId}），識別不應改變`);
    if (response.status >= 200 && response.status < 300) {
      assert.equal(response.body?.categoryId, categoryId, `回應的分類識別與原分類不同：${JSON.stringify(response.body)}`);
      assert.deepEqual(
        { name: after.name, kind: after.kind, archived: after.archived },
        { name: newName, kind: before.kind, archived: before.archived },
        `分類「${categoryName}」重新命名為「${newName}」後的權威狀態不符`,
      );
      delete this.categories[categoryName];
      this.categories[newName] = { id: categoryId, version: after.version };
    } else {
      assert.deepEqual(after, before, `重新命名被拒絕（${response.status}），但分類「${categoryName}」已被改動`);
    }
  },
);

// T054 `"{使用者}" 新增一個沒有名稱的支出分類`
// 送出前取操作前快照；呼叫 POST /categories，name 為空字串、類型支出；回應回寫 world.lastResponse。
// 權威狀態落地：分類清單不變（categories 與操作前快照逐列相同）。
When("{string} 新增一個沒有名稱的支出分類", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const before = await takeSnapshot(user.ledgerId);
  this.beforeSnapshot = before;
  this.lastResponse = await apiRequest("POST", "/categories", {
    cookie: user.cookie,
    body: { name: "", kind: "expense" },
  });

  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(
    after.categories,
    before.categories,
    `新增沒有名稱的支出分類後分類清單不應改變（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
  );
});

// T056 `"{使用者}" 新增一個沒有名稱的付款來源，類型 "{類型}"`
// 送出前取操作前快照（共通約定），呼叫 POST /payment-sources，name 為空字串、sourceType 依類型；
// 權威狀態落地：payment_sources 與操作前相同（付款來源清單不變）；回寫 world.lastResponse。
When(
  "{string} 新增一個沒有名稱的付款來源，類型 {string}",
  async function (this: LedgerWorld, userName: string, typeName: string) {
    // 類型中文名稱 → contract PaymentSourceType。
    const sourceTypes: Record<string, string> = {
      現金: "cash",
      信用卡: "credit_card",
      銀行帳戶: "bank_account",
      電子支付: "e_wallet",
      其他: "other",
    };
    const sourceType = sourceTypes[typeName];
    assert.ok(sourceType, `無法辨識的付款來源類型「${typeName}」`);

    const user = await this.user(userName);
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/payment-sources", {
      cookie: user.cookie,
      body: { name: "", sourceType },
    });

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(after.payment_sources, this.beforeSnapshot.payment_sources, "新增沒有名稱的付款來源後，付款來源清單不應改變");
  },
);

// T055 `"{使用者}" 把支出分類 "{分類}" 重新命名為空白`
// 送出前取操作前快照，帶分類目前版本（If-Match）呼叫 PATCH /categories/{categoryId}，name 為空字串；回應回寫 world.lastResponse。
// 權威狀態落地：分類名稱不變。
When("{string} 把支出分類 {string} 重新命名為空白", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);
  const [category] = await query<{ category_id: string; version: number }>(
    `SELECT category_id, version FROM categories WHERE ledger_id = $1 AND name = $2 AND kind = 'expense' ORDER BY created_at LIMIT 1`,
    [user.ledgerId, categoryName],
  );
  assert.ok(category, `找不到支出分類「${categoryName}」`);

  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("PATCH", `/categories/${category.category_id}`, {
    cookie: user.cookie,
    ifMatch: category.version,
    body: { name: "" },
  });

  const [stored] = await query<{ name: string }>(`SELECT name FROM categories WHERE category_id = $1 AND ledger_id = $2`, [
    category.category_id,
    user.ledgerId,
  ]);
  assert.equal(stored?.name, categoryName, `支出分類「${categoryName}」的名稱不應改變`);
});

// T052 `"{使用者}" 新增支出分類 "{分類}"`
// 送出前快照並呼叫 POST /categories（支出）；成功時新增分類，失敗時分類清單不變；回寫 world.lastResponse。
When("{string} 新增支出分類 {string}", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);
  const before = await takeSnapshot(user.ledgerId);
  this.beforeSnapshot = before;

  const response = await apiRequest("POST", "/categories", {
    cookie: user.cookie,
    body: { name: categoryName, kind: "expense" },
  });
  this.lastResponse = response;

  const after = await takeSnapshot(user.ledgerId);
  if (response.status >= 200 && response.status < 300) {
    const categoryId: string | undefined = response.body?.categoryId;
    assert.ok(categoryId, `新增分類成功回應缺少 categoryId：${JSON.stringify(response.body)}`);
    const [stored] = await query<{ category_id: string; name: string; kind: string; archived: boolean; version: number }>(
      `SELECT category_id, name, kind::text AS kind, archived_at IS NOT NULL AS archived, version
       FROM categories WHERE category_id = $1 AND ledger_id = $2`,
      [categoryId, user.ledgerId],
    );
    assert.ok(stored, `新增支出分類「${categoryName}」後資料庫找不到分類`);
    assert.deepEqual(
      { name: stored.name, kind: stored.kind, archived: stored.archived },
      { name: categoryName, kind: "expense", archived: false },
      `新增支出分類「${categoryName}」的權威狀態不符`,
    );
    this.categories[categoryName] = { id: stored.category_id, version: stored.version };
  } else {
    assert.deepEqual(
      after.categories,
      before.categories,
      `新增支出分類被拒絕（${response.status}）後分類清單應不變`,
    );
  }
});

// T062 `"{使用者}" 把記帳預設值設為支出分類 "{分類}"、付款來源 "{付款來源}"`
// 確保分類與付款來源存在後，帶帳本版本呼叫 PUT /ledger/defaults；成功時預設值更新，失敗時原值不變。
// 操作前取完整快照並將回應寫入 world.lastResponse。
When(
  "{string} 把記帳預設值設為支出分類 {string}、付款來源 {string}",
  async function (this: LedgerWorld, userName: string, categoryName: string, sourceName: string) {
    const user = await this.user(userName);
    const categoryId = this.categories[categoryName]?.id ?? (await ensureCategory(user.ledgerId, categoryName, "expense"));
    const paymentSourceId =
      this.paymentSources[sourceName]?.id ?? (await ensurePaymentSource(user.ledgerId, sourceName));

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const [before] = await query<{
      default_category_id: string | null;
      default_payment_source_id: string | null;
      default_payment_method: string | null;
      version: number;
    }>(
      `SELECT default_category_id, default_payment_source_id,
              default_payment_method::text AS default_payment_method, version
       FROM ledgers WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.ok(before, `找不到「${userName}」的帳本`);

    const response = await apiRequest("PUT", "/ledger/defaults", {
      cookie: user.cookie,
      ifMatch: before.version,
      body: {
        defaultCategoryId: categoryId,
        defaultPaymentMethod: "credit_card",
        defaultPaymentSourceId: paymentSourceId,
      },
    });
    this.lastResponse = response;

    const [after] = await query<{
      default_category_id: string | null;
      default_payment_source_id: string | null;
      default_payment_method: string | null;
      version: number;
    }>(
      `SELECT default_category_id, default_payment_source_id,
              default_payment_method::text AS default_payment_method, version
       FROM ledgers WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.ok(after, `PUT /ledger/defaults 後找不到「${userName}」的帳本`);

    if (response.status >= 200 && response.status < 300) {
      assert.deepEqual(
        {
          categoryId: after.default_category_id,
          paymentSourceId: after.default_payment_source_id,
          paymentMethod: after.default_payment_method,
        },
        { categoryId, paymentSourceId, paymentMethod: "credit_card" },
        `「${userName}」的記帳預設值權威狀態不符`,
      );
      this.ledgerVersion = response.body?.ledgerVersion ?? after.version;
    } else {
      assert.deepEqual(after, before, `設定預設值被拒絕（${response.status}）後原預設值應不變`);
    }
  },
);

// T067 `付款來源 "{付款來源}" 沒有期初餘額欄位`
// 必查：最近新增付款來源 API 回應物件不含任何餘額欄位，且 payment_sources 資料表沒有餘額欄位。
Then('付款來源 {string} 沒有期初餘額欄位', async function (this: LedgerWorld, sourceName: string) {
  const response = this.lastResponse;
  assert.ok(response, '找不到新增付款來源的 API 回應');
  assert.equal(response.status, 201, `新增付款來源未成功（${response.status}）：${JSON.stringify(response.body)}`);
  assert.equal(response.body?.name, sourceName, `最近的 API 回應不是付款來源「${sourceName}」：${JSON.stringify(response.body)}`);

  const responseBalanceFields = Object.keys(response.body ?? {}).filter((key) => /balance/i.test(key));
  assert.deepEqual(responseBalanceFields, [], `付款來源 API 回應不應包含餘額欄位：${responseBalanceFields.join(', ')}`);

  const user = await this.user();
  const source = this.paymentSources[sourceName];
  assert.ok(source, `world.paymentSources 中找不到「${sourceName}」`);
  const [stored] = await query<{ name: string }>(
    `SELECT name FROM payment_sources WHERE payment_source_id = $1 AND ledger_id = $2`,
    [source.id, user.ledgerId],
  );
  assert.equal(stored?.name, sourceName, `payment_sources 中找不到付款來源「${sourceName}」`);

  const balanceColumns = await query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'payment_sources'
       AND column_name ILIKE '%balance%'`,
  );
  assert.deepEqual(balanceColumns, [], `payment_sources 不應有餘額欄位：${balanceColumns.map((column) => column.column_name).join(', ')}`);
});

// T068 `設定中的記帳預設值為支出分類 "{分類}"、付款來源 "{付款來源}"`
// 再讀 GET /settings，核對 defaults 顯示名稱；並直接查 ledgers 欄位與參照資料，確認預設值識別一致。
Then(
  '設定中的記帳預設值為支出分類 {string}、付款來源 {string}',
  async function (this: LedgerWorld, categoryName: string, sourceName: string) {
    const user = await this.user();
    const response = await apiRequest("GET", "/settings", { cookie: user.cookie });
    assert.equal(response.status, 200, `GET /settings 失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.deepEqual(
      {
        category: response.body?.defaults?.category?.name,
        paymentSource: response.body?.defaults?.paymentSource?.name,
      },
      { category: categoryName, paymentSource: sourceName },
      `GET /settings 的記帳預設值不符「${categoryName}」／「${sourceName}」`,
    );

    const [stored] = await query<{
      default_category_id: string | null;
      category_name: string | null;
      default_payment_source_id: string | null;
      payment_source_name: string | null;
    }>(
      `SELECT l.default_category_id, c.name AS category_name,
              l.default_payment_source_id, ps.name AS payment_source_name
       FROM ledgers l
       LEFT JOIN categories c
         ON c.ledger_id = l.ledger_id AND c.category_id = l.default_category_id
       LEFT JOIN payment_sources ps
         ON ps.ledger_id = l.ledger_id AND ps.payment_source_id = l.default_payment_source_id
       WHERE l.ledger_id = $1`,
      [user.ledgerId],
    );
    assert.ok(stored, `找不到「${user.name}」的帳本`);
    assert.deepEqual(
      {
        categoryId: stored.default_category_id,
        category: stored.category_name,
        paymentSourceId: stored.default_payment_source_id,
        paymentSource: stored.payment_source_name,
      },
      {
        categoryId: response.body?.defaults?.category?.categoryId,
        category: categoryName,
        paymentSourceId: response.body?.defaults?.paymentSource?.paymentSourceId,
        paymentSource: sourceName,
      },
      `ledgers 的預設值與參照資料不一致「${categoryName}」／「${sourceName}」`,
    );
  },
);

// T070 `設定的付款來源包含 "{付款來源}"`
// 必查：設定查詢回應的 paymentSources 清單包含指定名稱。
Then('設定的付款來源包含 {string}', async function (this: LedgerWorld, sourceName: string) {
  const response = this.lastResponse;
  assert.ok(response, '找不到查看設定的 API 回應');
  assert.equal(response.status, 200, `查看設定失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const sources: Array<{ name?: string }> = response.body?.paymentSources ?? [];
  assert.ok(
    sources.some((source) => source.name === sourceName),
    `設定回應的付款來源清單不含「${sourceName}」：${JSON.stringify(sources)}`,
  );
});

// T069 `設定的分類如下：`
// 檢查 GET /settings 回應中的收入與支出分類（含封存）與 DataTable 完全一致，且列數相同。
Then('設定的分類如下：', async function (this: LedgerWorld, table: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, '找不到「查看設定」的 API 回應');
  assert.equal(response.status, 200, `GET /settings 失敗（${response.status}）：${JSON.stringify(response.body)}`);

  const expected = table.hashes().map((row) => {
    const kindByLabel: Record<string, string> = { 支出: 'expense', 收入: 'income' };
    const kind = kindByLabel[row['類型'] ?? ''];
    assert.ok(kind, `無法辨識分類類型「${row['類型']}」`);
    const archivedByLabel: Record<string, boolean> = { 是: true, 否: false };
    const archivedLabel = row['已封存'] ?? '';
    assert.ok(Object.hasOwn(archivedByLabel, archivedLabel), `無法辨識已封存值「${archivedLabel}」`);
    return { kind, name: row['名稱'], archived: archivedByLabel[archivedLabel] };
  });
  assert.ok(expected.every((row) => typeof row.name === 'string' && row.name.length > 0), '分類表格的名稱不可為空白');

  const actual = (response.body?.categories ?? []).map((category: { kind: string; name: string; archived: boolean }) => ({
    kind: category.kind,
    name: category.name,
    archived: category.archived,
  }));
  const sort = <T extends { kind: string; name: string; archived: boolean }>(rows: T[]) =>
    [...rows].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || Number(a.archived) - Number(b.archived));
  assert.equal(actual.length, expected.length, `設定回應分類列數 ${actual.length} 與表格列數 ${expected.length} 不同`);
  assert.deepEqual(sort(actual), sort(expected), 'GET /settings 的收入與支出分類（含封存）與表格不一致');
});

// 2026-11-06 封存預設分類的句型。
Given("{string} 把記帳預設分類設為 {string}", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);
  const settings = await apiRequest("GET", "/settings", { cookie: user.cookie });
  const category = settings.body.categories.find((item: { name: string; kind: string }) => item.name === categoryName && item.kind === "expense");
  assert.ok(category, `找不到支出分類「${categoryName}」`);
  const saved = await apiRequest("PUT", "/ledger/defaults", { cookie: user.cookie, ifMatch: settings.body.ledgerVersion, body: { defaultCategoryId: category.categoryId, defaultPaymentMethod: settings.body.defaults.paymentMethod, defaultPaymentSourceId: settings.body.defaults.paymentSource?.paymentSourceId ?? null } });
  assert.equal(saved.status, 200, `設定預設分類失敗：${JSON.stringify(saved.body)}`);
});
Then("記帳預設分類已清除", async function (this: LedgerWorld) {
  const user = await this.user();
  const settings = await apiRequest("GET", "/settings", { cookie: user.cookie });
  assert.equal(settings.body.defaults.category, null, "封存後預設分類應清除");
});

// 2026-11-07：恢復封存。
When("{string} 恢復支出分類 {string}", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);
  const [category] = await query<{ category_id: string; version: number }>(
    `SELECT category_id, version FROM categories WHERE ledger_id = $1 AND name = $2 AND kind = 'expense' ORDER BY created_at LIMIT 1`,
    [user.ledgerId, categoryName],
  );
  assert.ok(category, `找不到支出分類「${categoryName}」`);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("POST", `/categories/${category.category_id}/restore`, { cookie: user.cookie, ifMatch: category.version });
  const [after] = await query<{ archived: boolean; version: number }>(
    `SELECT archived_at IS NOT NULL AS archived, version FROM categories WHERE category_id = $1`,
    [category.category_id],
  );
  if (this.lastResponse.status === 200) {
    assert.equal(after?.archived, false, `恢復後「${categoryName}」不應是封存狀態`);
    this.categories[categoryName] = { id: category.category_id, version: after!.version };
  }
});

When("{string} 恢復付款來源 {string}", async function (this: LedgerWorld, userName: string, sourceName: string) {
  const user = await this.user(userName);
  const [source] = await query<{ payment_source_id: string; version: number }>(
    `SELECT payment_source_id, version FROM payment_sources WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
    [user.ledgerId, sourceName],
  );
  assert.ok(source, `找不到付款來源「${sourceName}」`);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("PATCH", `/payment-sources/${source.payment_source_id}`, { cookie: user.cookie, ifMatch: source.version, body: { archive: false } });
});

Then("記帳時可選的付款來源為 {string}", async function (this: LedgerWorld, listText: string) {
  const user = await this.user();
  const expected = [...parseList(listText)].sort();
  const response = await apiRequest("GET", "/settings", { cookie: user.cookie });
  assert.equal(response.status, 200, `GET /settings 失敗（${response.status}）`);
  const active = (response.body?.paymentSources as Array<{ name: string; archived: boolean }> ?? []).filter((item) => !item.archived).map((item) => item.name).sort();
  assert.deepEqual(active, expected, "GET /settings 中未封存的付款來源與預期不符");
  const stored = await query<{ name: string }>(`SELECT name FROM payment_sources WHERE ledger_id = $1 AND archived_at IS NULL`, [user.ledgerId]);
  assert.deepEqual(stored.map((row) => row.name).sort(), expected, "payment_sources 權威狀態與預期不符");
});

// 子類別：只有一層，掛在同類型、使用中的大類底下。
async function categoryRow(ledgerId: string, name: string) {
  const [row] = await query<{ category_id: string; parent_category_id: string | null; archived: boolean; version: number }>(
    `SELECT category_id, parent_category_id, archived_at IS NOT NULL AS archived, version
     FROM categories WHERE ledger_id = $1 AND name = $2 AND kind = 'expense' ORDER BY created_at LIMIT 1`,
    [ledgerId, name],
  );
  return row;
}

// `"{使用者}" 的支出分類 "{大類}" 底下有子類別 "{子類別}"`
Given(
  "{string} 的支出分類 {string} 底下有子類別 {string}",
  async function (this: LedgerWorld, userName: string, parentName: string, childName: string) {
    const user = await this.user(userName);
    const parentId = await ensureCategory(user.ledgerId, parentName, "expense");
    const response = await apiRequest("POST", "/categories", {
      cookie: user.cookie,
      body: { name: childName, kind: "expense", parentCategoryId: parentId },
    });
    assert.equal(response.status, 201, `建立子類別「${childName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const child = await categoryRow(user.ledgerId, childName);
    assert.ok(child, `資料庫找不到子類別「${childName}」`);
    assert.equal(child.parent_category_id, parentId, `「${childName}」應掛在「${parentName}」底下`);
    this.categories[childName] = { id: child.category_id, version: child.version };
  },
);

// `"{使用者}" 在支出分類 "{分類}" 底下新增子類別 "{子類別}"`
When(
  "{string} 在支出分類 {string} 底下新增子類別 {string}",
  async function (this: LedgerWorld, userName: string, parentName: string, childName: string) {
    const user = await this.user(userName);
    const parent = await categoryRow(user.ledgerId, parentName);
    assert.ok(parent, `找不到支出分類「${parentName}」`);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const response = await apiRequest("POST", "/categories", {
      cookie: user.cookie,
      body: { name: childName, kind: "expense", parentCategoryId: parent.category_id },
    });
    this.lastResponse = response;
    if (response.status === 201) {
      const child = await categoryRow(user.ledgerId, childName);
      assert.ok(child, `新增子類別「${childName}」後資料庫找不到分類`);
      assert.equal(child.parent_category_id, parent.category_id, `「${childName}」應掛在「${parentName}」底下`);
      this.categories[childName] = { id: child.category_id, version: child.version };
    } else {
      const after = await takeSnapshot(user.ledgerId);
      assert.deepEqual(after.categories, before.categories, `新增子類別被拒絕（${response.status}）後分類清單應不變`);
    }
  },
);

// `支出分類 "{子類別}" 是 "{大類}" 的子類別`
Then("支出分類 {string} 是 {string} 的子類別", async function (this: LedgerWorld, childName: string, parentName: string) {
  const user = await this.user();
  const settings = await apiRequest("GET", "/settings", { cookie: user.cookie });
  assert.equal(settings.status, 200, `讀取設定失敗（${settings.status}）`);
  const categories: Array<{ categoryId: string; name: string; kind: string; parentCategoryId: string | null; archived: boolean }> = settings.body.categories;
  const parent = categories.find((item) => item.kind === "expense" && item.name === parentName && !item.archived);
  const child = categories.find((item) => item.kind === "expense" && item.name === childName && !item.archived);
  assert.ok(parent && child, `設定中找不到「${parentName}」或「${childName}」：${JSON.stringify(categories)}`);
  assert.equal(child.parentCategoryId, parent.categoryId, `GET /settings 中「${childName}」應屬於「${parentName}」`);
  assert.equal(parent.parentCategoryId, null, `「${parentName}」應是大類`);
  const stored = await categoryRow(user.ledgerId, childName);
  assert.equal(stored?.parent_category_id, parent.categoryId, `categories 中「${childName}」的大類不符`);
});
