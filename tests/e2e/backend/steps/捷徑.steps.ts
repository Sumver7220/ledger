// 權威 DSL：specs/truth/features/backend/捷徑/dsl.md
// 捷徑的請求不帶 session，只帶設定碼金鑰（Authorization: Bearer）。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { apiRequest, testEndpoint, type ApiResponse } from "../support/api-client";
import { takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { parseAmount, parseList } from "../../shared/parse";
import { query } from "../../shared/db";

const codes = (world: LedgerWorld) => (world.memo.shortcutCodes ??= {}) as Record<string, string>;
const tokenIds = (world: LedgerWorld) => (world.memo.shortcutTokenIds ??= {}) as Record<string, string>;

function setupCodeOf(world: LedgerWorld, userName: string) {
  const code = codes(world)[userName];
  assert.ok(code, `「${userName}」還沒有產生捷徑設定碼`);
  return code;
}

/** 設定碼 `{網站網址}|{金鑰}` 中的金鑰。 */
const secretOf = (setupCode: string) => setupCode.slice(setupCode.lastIndexOf("|") + 1);

function shortcutRequest(world: LedgerWorld, userName: string, method: string, path: string, options: { body?: unknown; idempotencyKey?: string } = {}) {
  return apiRequest(method, path, {
    body: options.body,
    idempotencyKey: options.idempotencyKey ?? false,
    headers: { authorization: `Bearer ${secretOf(setupCodeOf(world, userName))}` },
  });
}

/** 操作前快照後送出捷徑記帳；成功時把新交易回寫到 world.transactions[項目]。 */
async function sendEntry(world: LedgerWorld, userName: string, body: Record<string, unknown>, idempotencyKey?: string): Promise<ApiResponse> {
  const user = await world.user(userName);
  world.beforeSnapshot = await takeSnapshot(user.ledgerId);
  const response = await shortcutRequest(world, userName, "POST", "/shortcut/entries", { body, idempotencyKey });
  world.lastResponse = response;
  const transaction = response.body?.transaction;
  if (response.status === 201 && transaction?.transactionId) {
    world.transactions[transaction.title] = { id: transaction.transactionId, version: transaction.version };
  }
  return response;
}

// `"{使用者}" 已產生捷徑設定碼`
Given("{string} 已產生捷徑設定碼", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const response = await apiRequest("POST", "/shortcut-tokens", { cookie: user.cookie, idempotencyKey: false });
  assert.equal(response.status, 201, `產生捷徑設定碼失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const setupCode: string = response.body.setupCode;
  assert.match(setupCode, /^https?:\/\/[^|]+\|lsk_[A-Za-z0-9_-]{43}$/, `設定碼格式不符：${setupCode}`);

  const [stored] = await query<{ token_hash: string; revoked: boolean }>(
    `SELECT token_hash, revoked_at IS NOT NULL AS revoked FROM shortcut_tokens WHERE token_id = $1 AND user_id = $2`,
    [response.body.token.tokenId, user.userId],
  );
  assert.ok(stored, "shortcut_tokens 沒有新產生的設定碼");
  assert.equal(stored.token_hash, createHash("sha256").update(secretOf(setupCode)).digest("hex"), "shortcut_tokens 應只存金鑰的 SHA-256");
  assert.equal(stored.revoked, false, "新產生的設定碼不應已撤銷");

  codes(this)[userName] = setupCode;
  tokenIds(this)[userName] = response.body.token.tokenId;
});

// `"{使用者}" 已撤銷捷徑設定碼`
Given("{string} 已撤銷捷徑設定碼", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const tokenId = tokenIds(this)[userName];
  assert.ok(tokenId, `「${userName}」還沒有產生捷徑設定碼`);
  const response = await apiRequest("DELETE", `/shortcut-tokens/${tokenId}`, { cookie: user.cookie });
  assert.equal(response.status, 204, `撤銷捷徑設定碼失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const [stored] = await query<{ revoked: boolean }>(`SELECT revoked_at IS NOT NULL AS revoked FROM shortcut_tokens WHERE token_id = $1`, [tokenId]);
  assert.equal(stored?.revoked, true, "shortcut_tokens 的 revoked_at 應已填入");
});

// `捷徑已以來源事件 "{事件}" 代 "{使用者}" 記下支出 "{項目}" {金額}`
Given(
  "捷徑已以來源事件 {string} 代 {string} 記下支出 {string} {amount}",
  async function (this: LedgerWorld, eventKey: string, userName: string, title: string, amount: number) {
    const response = await sendEntry(this, userName, { title, amount, category: "餐飲", paymentSource: "現金" }, eventKey);
    assert.equal(response.status, 201, `捷徑記帳失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const user = await this.user(userName);
    const [receipt] = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM source_event_receipts WHERE ledger_id = $1 AND channel = 'shortcut' AND event_key = $2`,
      [user.ledgerId, eventKey],
    );
    assert.equal(receipt.count, 1, `來源事件「${eventKey}」應以 channel = shortcut 留下收據`);
    this.sourceEventResponses[eventKey] = { status: response.status, body: response.body };
  },
);

// `捷徑以來源事件 "{事件}" 代 "{使用者}" 記下支出 "{項目}" {金額} 時暫時無法保存`
Given(
  "捷徑以來源事件 {string} 代 {string} 記下支出 {string} {amount} 時暫時無法保存",
  async function (this: LedgerWorld, eventKey: string, userName: string, title: string, amount: number) {
    const armed = await testEndpoint("PUT", "fault");
    assert.equal(armed.status, 200, "啟用暫時性保存故障應成功");
    try {
      const response = await sendEntry(this, userName, { title, amount, category: "餐飲", paymentSource: "現金" }, eventKey);
      assert.equal(response.status, 503, `預期暫時無法保存（503），實際 ${response.status}：${JSON.stringify(response.body)}`);
      assert.equal(response.body?.error?.retryable, true, "暫時無法保存應標示 retryable，捷徑才會保留待送檔");
    } finally {
      const disarmed = await testEndpoint("DELETE", "fault");
      assert.equal(disarmed.status, 200, "關閉暫時性保存故障應成功");
    }
    const user = await this.user(userName);
    const [receipt] = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM source_event_receipts WHERE ledger_id = $1 AND channel = 'shortcut' AND event_key = $2`,
      [user.ledgerId, eventKey],
    );
    assert.equal(receipt.count, 0, `暫時失敗不應留下來源事件「${eventKey}」的收據`);
    const [created] = await query<{ count: number }>(`SELECT count(*)::int AS count FROM transactions WHERE ledger_id = $1 AND title = $2`, [user.ledgerId, title]);
    assert.equal(created.count, 0, `暫時失敗不應新增「${title}」`);
  },
);

// `Apple Pay 已以來源事件 "{事件}" 觸發 "{使用者}" 的捷徑，金額 "{金額文字}"、商家 "{商家}"、卡片 "{卡片}"、日期 "{日期}"`
Given(
  "Apple Pay 已以來源事件 {string} 觸發 {string} 的捷徑，金額 {string}、商家 {string}、卡片 {string}、日期 {string}",
  async function (this: LedgerWorld, eventKey: string, userName: string, amount: string, merchant: string, card: string, transactionDate: string) {
    const response = await sendEntry(this, userName, { kind: "expense", amount, merchant, card, transactionDate }, eventKey);
    assert.equal(response.status, 201, `Apple Pay 記帳失敗（${response.status}）：${JSON.stringify(response.body)}`);
    this.sourceEventResponses[eventKey] = { status: response.status, body: response.body };
  },
);

// `捷徑以來源事件 "{事件}" 從待送檔補送 Apple Pay 刷卡，金額 "{金額文字}"、商家 "{商家}"、卡片 "{卡片}"、日期 "{日期}"`
When(
  "捷徑以來源事件 {string} 從待送檔補送 Apple Pay 刷卡，金額 {string}、商家 {string}、卡片 {string}、日期 {string}",
  async function (this: LedgerWorld, eventKey: string, amount: string, merchant: string, card: string, transactionDate: string) {
    await this.user();
    const body = { kind: "expense", amount, title: "", merchant, transactionDate, category: "", paymentSource: "", card };
    await sendEntry(this, this.currentUserName!, body, eventKey);
  },
);

// `捷徑以 "{使用者}" 的設定碼讀取記帳選單`
When("捷徑以 {string} 的設定碼讀取記帳選單", async function (this: LedgerWorld, userName: string) {
  await this.user(userName);
  this.lastResponse = await shortcutRequest(this, userName, "GET", "/shortcut/options");
});

// `"{使用者}" 用捷徑記下支出 "{項目}" {金額}，分類 "{分類}"，付款來源 "{付款來源}"`
When(
  "{string} 用捷徑記下支出 {string} {amount}，分類 {string}，付款來源 {string}",
  async function (this: LedgerWorld, userName: string, title: string, amount: number, category: string, paymentSource: string) {
    await sendEntry(this, userName, { title, amount, category, paymentSource });
  },
);

// `Apple Pay 刷卡觸發 "{使用者}" 的捷徑，金額 "{金額文字}"、商家 "{商家}"、卡片 "{卡片}"`
When(
  "Apple Pay 刷卡觸發 {string} 的捷徑，金額 {string}、商家 {string}、卡片 {string}",
  async function (this: LedgerWorld, userName: string, amount: string, merchant: string, card: string) {
    await sendEntry(this, userName, { amount, merchant, card });
  },
);

// `有人拿 "{使用者}" 的捷徑設定碼讀取所有紀錄`
When("有人拿 {string} 的捷徑設定碼讀取所有紀錄", async function (this: LedgerWorld, userName: string) {
  await this.user(userName);
  this.lastResponse = await shortcutRequest(this, userName, "GET", "/records");
});

// `捷徑以來源事件 "{事件}" 代 "{使用者}" 記下支出 "{項目}" {金額}`
When(
  "捷徑以來源事件 {string} 代 {string} 記下支出 {string} {amount}",
  async function (this: LedgerWorld, eventKey: string, userName: string, title: string, amount: number) {
    await sendEntry(this, userName, { title, amount, category: "餐飲", paymentSource: "現金" }, eventKey);
  },
);

// `捷徑回覆 "{訊息}"`
Then("捷徑回覆 {string}", function (this: LedgerWorld, expected: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚未送出任何操作（world.lastResponse 為空）");
  assert.equal(response.body?.message, expected, `捷徑回覆不符：${JSON.stringify(response.body)}`);
});

// `記帳選單如下：`
Then("記帳選單如下：", async function (this: LedgerWorld, table: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取記帳選單");
  assert.equal(response.status, 200, `讀取記帳選單失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const user = await this.user();
  const sorted = (items: string[]) => [...items].sort();

  for (const row of table.hashes()) {
    const menu = row["選單"]?.trim();
    const value = (row["選項"] ?? "").trim();
    switch (menu) {
      case "分類": {
        assert.deepEqual(sorted(response.body.categories), sorted(parseList(value)), `記帳選單的分類不符：${JSON.stringify(response.body)}`);
        const stored = await query<{ name: string }>(
          `SELECT name FROM categories WHERE ledger_id = $1 AND kind = 'expense' AND archived_at IS NULL`,
          [user.ledgerId],
        );
        assert.deepEqual(sorted(stored.map((item) => item.name)), sorted(parseList(value)), "categories 未封存的支出分類與選單不一致");
        break;
      }
      case "付款來源": {
        assert.deepEqual(sorted(response.body.paymentSources), sorted(parseList(value)), `記帳選單的付款來源不符：${JSON.stringify(response.body)}`);
        const stored = await query<{ name: string }>(
          `SELECT name FROM payment_sources WHERE ledger_id = $1 AND archived_at IS NULL`,
          [user.ledgerId],
        );
        assert.deepEqual(sorted(stored.map((item) => item.name)), sorted(parseList(value)), "payment_sources 未封存的付款來源與選單不一致");
        break;
      }
      case "預設分類":
        assert.equal(response.body.defaults.category, value || null, `記帳選單的預設分類不符：${JSON.stringify(response.body.defaults)}`);
        break;
      case "預設付款來源":
        assert.equal(response.body.defaults.paymentSource, value || null, `記帳選單的預設付款來源不符：${JSON.stringify(response.body.defaults)}`);
        break;
      default:
        throw new Error(`不支援的選單「${menu}」`);
    }
  }
});

// `捷徑收到與來源事件 "{事件}" 前次相同的回覆`
Then("捷徑收到與來源事件 {string} 前次相同的回覆", async function (this: LedgerWorld, eventKey: string) {
  const previous = this.sourceEventResponses[eventKey];
  assert.ok(previous, `找不到來源事件「${eventKey}」的首次回應`);
  const response = this.lastResponse;
  assert.ok(response, `找不到來源事件「${eventKey}」的重送回應`);
  assert.equal(response.status, previous.status, "重送回應狀態碼應與首次結果相同");
  assert.deepEqual(response.body, previous.body, "重送回應本體應與首次結果相同");
  assert.equal(response.headers.get("idempotent-replayed"), "true", "重送回應應標示 Idempotent-Replayed: true");

  const user = await this.user();
  const [receipt] = await query<{ count: number }>(
    `SELECT count(*)::int AS count FROM source_event_receipts WHERE ledger_id = $1 AND channel = 'shortcut' AND event_key = $2`,
    [user.ledgerId, eventKey],
  );
  assert.equal(receipt.count, 1, `來源事件「${eventKey}」的 source_event_receipts 應仍只有一列`);
});

// `"{使用者}" 用捷徑記下支出，內容如下：`
When("{string} 用捷徑記下支出，內容如下：", async function (this: LedgerWorld, userName: string, table: DataTable) {
  const fields: Record<string, string> = { 品項: "title", 金額: "amount", 商家: "merchant", 日期: "transactionDate", 分類: "category", 付款來源: "paymentSource" };
  const body: Record<string, unknown> = { kind: "expense" };
  for (const row of table.hashes()) {
    const key = fields[row["欄位"]?.trim() ?? ""];
    if (!key) throw new Error(`不支援的欄位「${row["欄位"]}」`);
    body[key] = key === "amount" ? parseAmount(row["值"] ?? "") : (row["值"] ?? "").trim();
  }
  await sendEntry(this, userName, body);
});

// `"{使用者}" 用捷徑記下收入 "{項目}" {金額}，分類 "{分類}"`
When(
  "{string} 用捷徑記下收入 {string} {amount}，分類 {string}",
  async function (this: LedgerWorld, userName: string, title: string, amount: number, category: string) {
    await sendEntry(this, userName, { kind: "income", title, amount, category });
  },
);

// `記帳選單的兩層分類如下：`
Then("記帳選單的兩層分類如下：", async function (this: LedgerWorld, table: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取記帳選單");
  assert.equal(response.status, 200, `讀取記帳選單失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const user = await this.user();
  const kinds: Record<string, "expense" | "income"> = { 支出: "expense", 收入: "income" };
  const rows = table.hashes().map((row) => ({ kind: kinds[row["類型"]?.trim() ?? ""], group: (row["大類"] ?? "").trim(), children: parseList((row["子類別"] ?? "").trim()) }));
  for (const row of rows) assert.ok(row.kind, "類型必須是「支出」或「收入」");

  for (const kind of ["expense", "income"] as const) {
    const menu: { groups: string[]; subcategories: Record<string, string[]> } | undefined = response.body.categoryMenus?.[kind];
    assert.ok(menu, `記帳選單缺少 categoryMenus.${kind}：${JSON.stringify(response.body)}`);
    const expected = rows.filter((row) => row.kind === kind);
    assert.deepEqual([...menu.groups].sort(), expected.map((row) => row.group).sort(), `${kind} 的大類不符：${JSON.stringify(menu)}`);
    for (const row of expected) {
      const second: string[] = menu.subcategories[row.group];
      assert.ok(Array.isArray(second), `大類「${row.group}」沒有第二層：${JSON.stringify(menu)}`);
      if (!row.children.length) {
        assert.deepEqual(second, [], `大類「${row.group}」沒有子類別時第二層應為空`);
        continue;
      }
      assert.equal(second[0], row.group, `大類「${row.group}」的第二層第一個應是大類本身`);
      assert.deepEqual(second.slice(1).sort(), [...row.children].sort(), `大類「${row.group}」的子類別不符`);
      // 權威狀態：子類別都掛在這個大類底下、同類型且未封存。
      for (const label of row.children) {
        const name = label.slice(label.lastIndexOf("›") + 1).trim();
        const [stored] = await query<{ parent: string | null; kind: string; archived: boolean }>(
          `SELECT p.name AS parent, c.kind::text AS kind, c.archived_at IS NOT NULL AS archived
             FROM categories c LEFT JOIN categories p ON p.category_id = c.parent_category_id
            WHERE c.ledger_id = $1 AND c.name = $2 AND c.kind = $3::category_kind`,
          [user.ledgerId, name, kind],
        );
        assert.deepEqual(stored, { parent: row.group, kind, archived: false }, `子類別「${label}」的權威狀態不符`);
      }
    }
  }
});
