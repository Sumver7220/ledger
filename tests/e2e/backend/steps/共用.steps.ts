// 權威 DSL：specs/truth/features/backend/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { Given, Then, type DataTable } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { errorCodeForMessage, stripThousands } from "../support/error-codes";
import { fixedPlanSequenceForMonth } from "../support/plan-periods";
import { changedTables, takeSnapshot, type Snapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { buildCsv } from "../../shared/files/csv";
import { blankToUndefined, parseAmount, parseDate } from "../../shared/parse";
import { ensureCategory, ensureCounterparty, ensurePaymentSource } from "../../shared/reference-data";

// T013 `"{使用者}" 的帳本有以下收支：`
// 逐列 POST /transactions 建立一般收支；預設分類支出「餐飲」、收入「薪資」，支出預設付款來源「現金」（欄位存在但空白表示未指定）。
Given("{string} 的帳本有以下收支：", async function (this: LedgerWorld, userName: string, table: DataTable) {
  const user = await this.user(userName);
  for (const row of table.hashes()) {
    const kindText = row["類型"]?.trim();
    const kind = kindText === "支出" ? "expense" : kindText === "收入" ? "income" : undefined;
    if (!kind) throw new Error(`類型必須是「支出」或「收入」：${kindText}`);
    const title = blankToUndefined(row["項目"]);
    if (!title) throw new Error("項目為必填");
    const amount = parseAmount(row["金額"] ?? "");
    const transactionDate = parseDate(row["記帳日期"] ?? "");

    const categoryName = blankToUndefined(row["分類"]) ?? (kind === "expense" ? "餐飲" : "薪資");
    const body: Record<string, unknown> = {
      kind,
      amount,
      title,
      transactionDate,
      categoryId: await ensureCategory(user.ledgerId, categoryName, kind),
    };
    const merchant = blankToUndefined(row["商家"]);
    if (merchant) body.merchant = merchant;
    if (kind === "expense") {
      const sourceName = "付款來源" in row ? blankToUndefined(row["付款來源"]) : "現金";
      if (sourceName) {
        body.paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
        body.paymentMethod = sourceName.includes("現金") ? "cash" : "credit_card";
      }
    }

    const response = await apiRequest("POST", "/transactions", { cookie: user.cookie, body });
    assert.equal(response.status, 201, `建立收支「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const transactionId: string = response.body.transactionId;

    const [stored] = await query<{ kind: string; channel: string; version: number; merchant: string | null }>(
      `SELECT kind::text AS kind, created_via::text AS channel, version, merchant FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transactionId, user.ledgerId],
    );
    assert.deepEqual(stored, { kind, channel: "web", version: 1, merchant: merchant ?? null }, `收支「${title}」的權威狀態不符`);

    this.transactions[title] = { id: transactionId, version: stored.version };
  }
});

// T033 `這次操作被拒絕，錯誤是 "{錯誤}"`
// 必查 world.lastResponse：4xx／5xx 的 ErrorResponse，message 去千分位後與「錯誤」相同，code 為 ErrorCode 表中該原文的碼；不得為 2xx。
Then("這次操作被拒絕，錯誤是 {string}", function (this: LedgerWorld, expectedMessage: string) {
  const expectedCode = errorCodeForMessage(expectedMessage);
  const response = this.lastResponse;
  assert.ok(response, "尚未送出任何操作（world.lastResponse 為空）");
  const dump = JSON.stringify(response.body);
  assert.ok(response.status >= 400 && response.status < 600, `操作應被拒絕（4xx／5xx），實際 ${response.status}：${dump}`);

  const error = response.body?.error;
  assert.ok(error && typeof error === "object", `回應不是 ErrorResponse：${dump}`);
  assert.equal(typeof error.message, "string", `ErrorResponse 缺少 message：${dump}`);
  assert.equal(stripThousands(error.message), stripThousands(expectedMessage), `錯誤原文不符：${dump}`);
  assert.equal(error.code, expectedCode, `錯誤碼不符：${dump}`);
});

// T014`"{使用者}" 有 {日期} 的支出 "{項目}" {金額}，分類 "{分類}"`
// POST /transactions 建立一般支出；預設付款來源「現金」。權威狀態：transactions 有該筆、version = 1；回寫 world.transactions[項目]。
Given(
  "{string} 有 {date} 的支出 {string} {amount}，分類 {string}",
  async function (this: LedgerWorld, userName: string, transactionDate: string, title: string, amount: number, categoryName: string) {
    const user = await this.user(userName);
    const sourceName = "現金";
    const body = {
      kind: "expense",
      amount,
      title,
      transactionDate,
      categoryId: await ensureCategory(user.ledgerId, categoryName, "expense"),
      paymentSourceId: await ensurePaymentSource(user.ledgerId, sourceName),
      paymentMethod: "cash",
    };

    const response = await apiRequest("POST", "/transactions", { cookie: user.cookie, body });
    assert.equal(response.status, 201, `建立支出「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const transactionId: string = response.body.transactionId;

    const [stored] = await query<{ kind: string; version: number }>(
      `SELECT kind::text AS kind, version FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transactionId, user.ledgerId],
    );
    assert.ok(stored, `支出「${title}」未寫入 transactions`);
    assert.deepEqual(stored, { kind: "expense", version: 1 }, `支出「${title}」的權威狀態不符`);

    this.transactions[title] = { id: transactionId, version: stored.version };
  },
);

// T022 `"{使用者}" 有收入分類 "{分類}"`
// 重用或建立收入分類；權威狀態：categories 有該收入分類且未封存；回寫 world.categories[分類]。
Given("{string} 有收入分類 {string}", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);
  const categoryId = await ensureCategory(user.ledgerId, categoryName, "income");

  const [stored] = await query<{ name: string; kind: string; archived: boolean; version: number }>(
    `SELECT name, kind::text AS kind, archived_at IS NOT NULL AS archived, version FROM categories WHERE category_id = $1 AND ledger_id = $2`,
    [categoryId, user.ledgerId],
  );
  assert.ok(stored, `資料庫找不到收入分類「${categoryName}」`);
  assert.deepEqual(
    { name: stored.name, kind: stored.kind, archived: stored.archived },
    { name: categoryName, kind: "income", archived: false },
    `收入分類「${categoryName}」的權威狀態不符`,
  );

  this.categories[categoryName] = { id: categoryId, version: stored.version };
});

// T023 `"{使用者}" 的支出分類 "{分類}" 已封存`
// 分類不存在時先 POST /categories 建立支出分類，再 POST /categories/{id}/archive（帶目前版本）；已封存者不重複封存。
Given("{string} 的支出分類 {string} 已封存", async function (this: LedgerWorld, userName: string, categoryName: string) {
  const user = await this.user(userName);

  const [existing] = await query<{ category_id: string; archived: boolean; version: number }>(
    `SELECT category_id, archived_at IS NOT NULL AS archived, version FROM categories
     WHERE ledger_id = $1 AND name = $2 AND kind = 'expense' ORDER BY created_at LIMIT 1`,
    [user.ledgerId, categoryName],
  );

  let categoryId: string;
  let version: number;
  let archived: boolean;
  if (existing) {
    ({ category_id: categoryId, version, archived } = existing);
  } else {
    const created = await apiRequest("POST", "/categories", {
      cookie: user.cookie,
      body: { name: categoryName, kind: "expense" },
    });
    assert.equal(created.status, 201, `建立支出分類「${categoryName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    categoryId = created.body.categoryId;
    version = created.body.version;
    archived = false;
  }

  if (!archived) {
    const response = await apiRequest("POST", `/categories/${categoryId}/archive`, { cookie: user.cookie, ifMatch: version });
    assert.equal(response.status, 200, `封存支出分類「${categoryName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
  }

  const [stored] = await query<{ archived: boolean; version: number }>(
    `SELECT archived_at IS NOT NULL AS archived, version FROM categories WHERE category_id = $1 AND ledger_id = $2`,
    [categoryId, user.ledgerId],
  );
  assert.ok(stored?.archived, `支出分類「${categoryName}」的 archived_at 應不為 null`);

  this.categories[categoryName] = { id: categoryId, version: stored.version };
});

// T024 `"{使用者}" 的付款來源 "{付款來源}" 已封存`
// 付款來源不存在時先 POST /payment-sources 建立（名稱含「現金」為現金，其餘為信用卡），再 PATCH /payment-sources/{id} 封存。
Given("{string} 的付款來源 {string} 已封存", async function (this: LedgerWorld, userName: string, sourceName: string) {
  const user = await this.user(userName);

  const [existing] = await query<{ payment_source_id: string; version: number; archived: boolean }>(
    `SELECT payment_source_id, version, archived_at IS NOT NULL AS archived FROM payment_sources WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
    [user.ledgerId, sourceName],
  );
  let paymentSourceId: string;
  let version: number;
  let archived: boolean;
  if (existing) {
    ({ payment_source_id: paymentSourceId, version, archived } = existing);
  } else {
    const created = await apiRequest("POST", "/payment-sources", {
      cookie: user.cookie,
      body: { name: sourceName, sourceType: sourceName.includes("現金") ? "cash" : "credit_card" },
    });
    assert.equal(created.status, 201, `建立付款來源「${sourceName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    paymentSourceId = created.body.paymentSourceId;
    version = created.body.version;
    archived = false;
  }

  if (!archived) {
    const response = await apiRequest("PATCH", `/payment-sources/${paymentSourceId}`, {
      cookie: user.cookie,
      body: { archive: true },
      ifMatch: version,
    });
    assert.equal(response.status, 200, `封存付款來源「${sourceName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
  }

  const [stored] = await query<{ archived_at: Date | null; version: number }>(
    `SELECT archived_at, version FROM payment_sources WHERE payment_source_id = $1 AND ledger_id = $2`,
    [paymentSourceId, user.ledgerId],
  );
  assert.ok(stored, `付款來源「${sourceName}」不在資料庫中`);
  assert.notEqual(stored.archived_at, null, `付款來源「${sourceName}」的 archived_at 應不為 null`);

  this.paymentSources[sourceName] = { id: paymentSourceId, version: stored.version };
});

// T025 `"{使用者}" 的記帳預設值為支出分類 "{分類}"、付款來源 "{付款來源}"`
// 確保支出分類與付款來源存在後 PUT /ledger/defaults（預設付款管道：信用卡）；驗 ledgers 預設值已更新，回寫 world.ledgerVersion。
Given(
  "{string} 的記帳預設值為支出分類 {string}、付款來源 {string}",
  async function (this: LedgerWorld, userName: string, categoryName: string, sourceName: string) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);

    const [ledger] = await query<{ version: number }>(`SELECT version FROM ledgers WHERE ledger_id = $1`, [user.ledgerId]);
    assert.ok(ledger, `找不到「${userName}」的帳本`);

    const response = await apiRequest("PUT", "/ledger/defaults", {
      cookie: user.cookie,
      ifMatch: ledger.version,
      body: { defaultCategoryId: categoryId, defaultPaymentMethod: "credit_card", defaultPaymentSourceId: paymentSourceId },
    });
    assert.equal(response.status, 200, `設定記帳預設值失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const [stored] = await query<{
      default_category_id: string | null;
      default_payment_source_id: string | null;
      default_payment_method: string | null;
      version: number;
    }>(
      `SELECT default_category_id, default_payment_source_id, default_payment_method::text AS default_payment_method, version
         FROM ledgers WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.deepEqual(
      {
        categoryId: stored.default_category_id,
        paymentSourceId: stored.default_payment_source_id,
        paymentMethod: stored.default_payment_method,
      },
      { categoryId, paymentSourceId, paymentMethod: "credit_card" },
      `「${userName}」的記帳預設值權威狀態不符`,
    );

    this.ledgerVersion = response.body?.ledgerVersion ?? stored.version;
  },
);

// T027 `"{項目}" 已有 {日期} 的退款 {金額}`
// 對一般支出 world.transactions[項目] 呼叫 POST /transactions/{id}/refunds；refunds 新增一筆且 self_amount = 退款金額。
// 回寫 world.refunds[項目]（依日期排列），並把原消費遞增後的版本寫回 world.transactions[項目]。
Given("{string} 已有 {date} 的退款 {amount}", async function (this: LedgerWorld, title: string, refundDate: string, amount: number) {
  const user = await this.user();
  const transaction = this.transactions[title];
  if (!transaction) throw new Error(`找不到收支「${title}」，請先以 Given 建立`);

  const response = await apiRequest("POST", `/transactions/${transaction.id}/refunds`, {
    cookie: user.cookie,
    body: { refundDate, amount },
  });
  assert.equal(response.status, 201, `記「${title}」的退款失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const refundId: string = response.body.refund.refundId;

  const [stored] = await query<{ transactionId: string; refundDate: string; amount: number; selfAmount: number }>(
    `SELECT transaction_id::text AS "transactionId", to_char(refund_date, 'YYYY-MM-DD') AS "refundDate", amount, self_amount AS "selfAmount"
       FROM refunds WHERE refund_id = $1 AND ledger_id = $2`,
    [refundId, user.ledgerId],
  );
  assert.deepEqual(
    stored,
    { transactionId: transaction.id, refundDate, amount, selfAmount: amount },
    `「${title}」退款的權威狀態不符`,
  );

  const version = response.body.transaction?.version;
  if (typeof version === "number") transaction.version = version;
  const refunds = (this.refunds[title] ??= []);
  refunds.push({ id: refundId, refundDate, amount });
  refunds.sort((a, b) => String(a.refundDate).localeCompare(String(b.refundDate)));
});

// T029 `"{使用者}" 有固定支出 "{名稱}"：每月 {日} 日 {金額}，從 {月份}開始，付款來源 "{付款來源}"`
// POST /plans/fixed 建立啟用中的固定支出；預設分類「娛樂」。不檢查各期是否已具體化。
Given(
  "{string} 有固定支出 {string}：每月 {int} 日 {amount}，從 {month}開始，付款來源 {string}",
  async function (
    this: LedgerWorld,
    userName: string,
    planName: string,
    dayOfMonth: number,
    plannedAmount: number,
    startMonth: string,
    sourceName: string,
  ) {
    const user = await this.user(userName);
    const body = {
      name: planName,
      plannedAmount,
      categoryId: await ensureCategory(user.ledgerId, "娛樂", "expense"),
      paymentSourceId: await ensurePaymentSource(user.ledgerId, sourceName),
      paymentMethod: sourceName.includes("現金") ? "cash" : "credit_card",
      dayOfMonth,
      startMonth,
      active: true,
    };

    const response = await apiRequest("POST", "/plans/fixed", { cookie: user.cookie, body });
    assert.equal(response.status, 201, `建立固定支出「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const planId: string = response.body.planId;

    const [stored] = await query<{ kind: string; status: string; version: number }>(
      `SELECT kind::text AS kind, status::text AS status, version FROM plans WHERE plan_id = $1 AND ledger_id = $2`,
      [planId, user.ledgerId],
    );
    assert.ok(stored, `plans 找不到固定支出「${planName}」`);
    assert.deepEqual({ kind: stored.kind, status: stored.status }, { kind: "fixed", status: "active" }, `固定支出「${planName}」的權威狀態不符`);

    this.plans[planName] = { id: planId, version: stored.version, kind: "fixed" };
  },
);

// T026 `"{使用者}" 的 {月份}預算如下：`
// PUT /budgets/{month} 整月設定：`總支出預算`、`預計收入` 為月層欄位，其餘項目為支出分類預算；表格未列的項目為未設定（null／不列）。
// 權威狀態：monthly_budgets 有該月一列，category_budgets 恰為表格列出的分類。回寫 world.budgets[月份]（版本）。
Given("{string} 的 {month}預算如下：", async function (this: LedgerWorld, userName: string, month: string, table: DataTable) {
  const user = await this.user(userName);
  let totalBudget: number | null = null;
  let expectedIncome: number | null = null;
  const categoryBudgets: { categoryId: string; amount: number }[] = [];
  const expectedCategories = new Map<string, number>();
  for (const row of table.hashes()) {
    const item = blankToUndefined(row["項目"]);
    if (!item) throw new Error("項目為必填");
    const amount = parseAmount(row["金額"] ?? "");
    if (item === "總支出預算") totalBudget = amount;
    else if (item === "預計收入") expectedIncome = amount;
    else {
      const categoryId = await ensureCategory(user.ledgerId, item, "expense");
      categoryBudgets.push({ categoryId, amount });
      expectedCategories.set(categoryId, amount);
    }
  }

  // 該月尚未設定時 version = 0（If-Match "0" 建立）；已設定時帶目前版本。
  const current = await apiRequest("GET", `/budgets/${month}`, { cookie: user.cookie });
  assert.equal(current.status, 200, `讀取 ${month} 預算失敗（${current.status}）：${JSON.stringify(current.body)}`);
  const response = await apiRequest("PUT", `/budgets/${month}`, {
    cookie: user.cookie,
    ifMatch: current.body.version ?? 0,
    body: { totalBudget, categoryBudgets, expectedIncome },
  });
  assert.equal(response.status, 200, `設定 ${month} 預算失敗（${response.status}）：${JSON.stringify(response.body)}`);

  const [stored] = await query<{ budget_id: string; total_budget: number | null; expected_income: number | null; version: number }>(
    `SELECT budget_id, total_budget, expected_income, version FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
    [user.ledgerId, `${month}-01`],
  );
  assert.ok(stored, `monthly_budgets 沒有 ${month} 的預算列`);
  assert.equal(stored.total_budget, totalBudget, `${month} 總支出預算不符`);
  assert.equal(stored.expected_income, expectedIncome, `${month} 預計收入不符`);

  const storedCategories = await query<{ category_id: string; amount: number }>(
    `SELECT category_id, amount FROM category_budgets WHERE ledger_id = $1 AND budget_id = $2`,
    [user.ledgerId, stored.budget_id],
  );
  assert.deepEqual(
    new Map(storedCategories.map((row) => [row.category_id, row.amount])),
    expectedCategories,
    `${month} 的 category_budgets 與表格列出的分類不符`,
  );
  if (typeof response.body?.version === "number") {
    assert.equal(response.body.version, stored.version, `${month} 預算回應版本與 monthly_budgets.version 不符`);
  }

  this.budgets[month] = { id: stored.budget_id, version: stored.version };
});

// T019 `"{使用者}" 在 {日期} 向 "{對象}" 借 {金額}`
// POST /debts 建立方向 borrowed 的手動往來；權威狀態：debts 有方向 borrowed 的手動往來；回寫 world.debts[對象][`borrowed:發生日期`]（同對象多筆時以方向與發生日期區分，與 T018 一致）。
Given(
  "{string} 在 {date} 向 {string} 借 {amount}",
  async function (this: LedgerWorld, userName: string, occurredOn: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const counterpartyId = await ensureCounterparty(user.ledgerId, counterpartyName);
    const response = await apiRequest("POST", "/debts", {
      cookie: user.cookie,
      body: { counterparty: { counterpartyId }, direction: "borrowed", originalAmount: amount, occurredOn },
    });
    assert.equal(response.status, 201, `建立向「${counterpartyName}」借入失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const debtId: string = response.body.debtId;

    const [stored] = await query<{
      counterparty_id: string;
      direction: string;
      original_amount: number;
      occurred_on: string;
      manual: boolean;
      version: number;
    }>(
      `SELECT counterparty_id, direction::text AS direction, original_amount, occurred_on,
              (source_transaction_id IS NULL AND source_refund_id IS NULL) AS manual, version
         FROM debts WHERE debt_id = $1 AND ledger_id = $2`,
      [debtId, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到向「${counterpartyName}」的借入`);
    assert.deepEqual(
      {
        counterpartyId: stored.counterparty_id,
        direction: stored.direction,
        originalAmount: stored.original_amount,
        occurredOn: stored.occurred_on,
        manual: stored.manual,
      },
      { counterpartyId, direction: "borrowed", originalAmount: amount, occurredOn, manual: true },
      `向「${counterpartyName}」的借入權威狀態不符`,
    );

    this.counterparties[counterpartyName] ??= { id: counterpartyId };
    const debtsOfCounterparty = (this.debts[counterpartyName] ??= {});
    let key = `borrowed:${occurredOn}`;
    for (let n = 2; key in debtsOfCounterparty; n += 1) key = `borrowed:${occurredOn}#${n}`;
    debtsOfCounterparty[key] = { id: debtId, version: stored.version, direction: "borrowed", occurredOn, counterpartyId, amount };
  },
);

// T016 `"{使用者}" 有 {日期} 由 "{對象}" 代付的 "{項目}" {金額}`
// POST /paid-by-other 記他人代付；預設分類「餐飲」，代付對象不存在時先建立。
// 權威狀態：transactions 一筆 paid_by_other（amount = 金額），debts 一筆方向 paid_by_other、原始金額 = 金額。
// 回寫 world.transactions[項目]、world.debts[項目][對象]。
Given(
  "{string} 有 {date} 由 {string} 代付的 {string} {amount}",
  async function (this: LedgerWorld, userName: string, transactionDate: string, payerName: string, title: string, amount: number) {
    const user = await this.user(userName);
    const counterpartyId = await ensureCounterparty(user.ledgerId, payerName);
    const body = {
      payer: { counterpartyId },
      amount,
      title,
      transactionDate,
      categoryId: await ensureCategory(user.ledgerId, "餐飲", "expense"),
    };

    const response = await apiRequest("POST", "/paid-by-other", { cookie: user.cookie, body });
    assert.equal(response.status, 201, `記他人代付「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const transactionId: string = response.body.transactionId;

    const [stored] = await query<{ kind: string; amount: number; version: number }>(
      `SELECT kind::text AS kind, amount, version FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transactionId, user.ledgerId],
    );
    assert.ok(stored, `他人代付「${title}」未寫入 transactions`);
    assert.deepEqual(
      { kind: stored.kind, amount: stored.amount },
      { kind: "paid_by_other", amount },
      `他人代付「${title}」的權威狀態不符`,
    );

    const debts = await query<{ debt_id: string; direction: string; original_amount: number; version: number }>(
      `SELECT debt_id, direction::text AS direction, original_amount, version FROM debts
        WHERE ledger_id = $1 AND source_transaction_id = $2 AND counterparty_id = $3`,
      [user.ledgerId, transactionId, counterpartyId],
    );
    assert.equal(debts.length, 1, `他人代付「${title}」應對「${payerName}」建立一筆往來，實際 ${debts.length} 筆`);
    const [debt] = debts;
    assert.deepEqual(
      { direction: debt.direction, originalAmount: debt.original_amount },
      { direction: "paid_by_other", originalAmount: amount },
      `他人代付「${title}」對「${payerName}」的往來不符`,
    );

    this.transactions[title] = { id: transactionId, version: stored.version };
    this.debts[title] ??= {};
    this.debts[title][payerName] = { id: debt.debt_id, version: debt.version, counterpartyId };
  },
);

// T018 `"{使用者}" 在 {日期} 借給 "{對象}" {金額}`
// POST /debts（方向 lent）建立手動往來；對象不存在時先寫入資料庫。回寫 world.debts[對象]，以 `lent:{發生日期}` 區分同對象多筆。
Given(
  "{string} 在 {date} 借給 {string} {amount}",
  async function (this: LedgerWorld, userName: string, occurredOn: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const counterpartyId = await ensureCounterparty(user.ledgerId, counterpartyName);

    const response = await apiRequest("POST", "/debts", {
      cookie: user.cookie,
      body: { counterparty: { counterpartyId }, direction: "lent", originalAmount: amount, occurredOn },
    });
    assert.equal(response.status, 201, `借給「${counterpartyName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const debtId: string = response.body.debtId;

    const [stored] = await query<{
      counterparty_id: string;
      direction: string;
      original_amount: number;
      occurred_on: string;
      source_transaction_id: string | null;
      source_refund_id: string | null;
      version: number;
    }>(
      `SELECT counterparty_id, direction::text AS direction, original_amount, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on,
              source_transaction_id, source_refund_id, version
         FROM debts WHERE debt_id = $1 AND ledger_id = $2`,
      [debtId, user.ledgerId],
    );
    assert.ok(stored, `debts 找不到借給「${counterpartyName}」的往來 ${debtId}`);
    assert.deepEqual(
      {
        counterpartyId: stored.counterparty_id,
        direction: stored.direction,
        originalAmount: stored.original_amount,
        occurredOn: stored.occurred_on,
        sourceTransactionId: stored.source_transaction_id,
        sourceRefundId: stored.source_refund_id,
      },
      { counterpartyId, direction: "lent", originalAmount: amount, occurredOn, sourceTransactionId: null, sourceRefundId: null },
      `借給「${counterpartyName}」的權威狀態不符`,
    );

    const debtsOfCounterparty = (this.debts[counterpartyName] ??= {});
    let key = `lent:${occurredOn}`;
    for (let n = 2; key in debtsOfCounterparty; n += 1) key = `lent:${occurredOn}#${n}`;
    debtsOfCounterparty[key] = { id: debtId, version: stored.version, direction: "lent", occurredOn, counterpartyId, amount };
  },
);

// T015 `"{使用者}" 有 {日期} 的代墊付款 "{項目}" 付款合計 {金額}，分攤如下：`
// POST /split-payments：`自己` 列為自己分攤，其他列為對象分攤（對象不存在時以新名稱建立）；預設付款來源「主要信用卡」、分類「餐飲」。
Given(
  "{string} 有 {date} 的代墊付款 {string} 付款合計 {amount}，分攤如下：",
  async function (this: LedgerWorld, userName: string, transactionDate: string, title: string, paymentTotal: number, table: DataTable) {
    const user = await this.user(userName);
    let selfShare = 0;
    const shareAmounts = new Map<string, number>();
    const shares: { counterparty: { counterpartyId: string } | { newName: string }; amount: number }[] = [];
    for (const row of table.hashes()) {
      const name = blankToUndefined(row["分攤"]);
      if (!name) throw new Error("分攤為必填");
      const amount = parseAmount(row["金額"] ?? "");
      if (name === "自己") {
        selfShare = amount;
        continue;
      }
      if (shareAmounts.has(name)) throw new Error(`同一付款中對象「${name}」只能出現一次`);
      shareAmounts.set(name, amount);
      const [existing] = await query<{ counterparty_id: string }>(
        `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
        [user.ledgerId, name],
      );
      shares.push({ counterparty: existing ? { counterpartyId: existing.counterparty_id } : { newName: name }, amount });
    }

    const sourceName = "主要信用卡";
    const body = {
      paymentTotal,
      selfShare,
      shares,
      title,
      transactionDate,
      categoryId: await ensureCategory(user.ledgerId, "餐飲", "expense"),
      paymentMethod: "credit_card",
      paymentSourceId: await ensurePaymentSource(user.ledgerId, sourceName),
    };
    const response = await apiRequest("POST", "/split-payments", { cookie: user.cookie, body });
    assert.equal(response.status, 201, `建立代墊付款「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const transactionId: string = response.body.transactionId;

    const [stored] = await query<{ kind: string; amount: number; payment_total: number | null; version: number }>(
      `SELECT kind::text AS kind, amount, payment_total, version FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transactionId, user.ledgerId],
    );
    assert.deepEqual(
      stored && { kind: stored.kind, amount: stored.amount, paymentTotal: stored.payment_total },
      { kind: "split_payment", amount: selfShare, paymentTotal },
      `代墊付款「${title}」的權威狀態不符`,
    );

    const debts = await query<{ debt_id: string; name: string; direction: string; original_amount: number; version: number }>(
      `SELECT d.debt_id, c.name, d.direction::text AS direction, d.original_amount, d.version
         FROM debts d JOIN counterparties c ON c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.source_transaction_id = $2`,
      [user.ledgerId, transactionId],
    );
    assert.deepEqual(
      debts.map((d) => ({ name: d.name, direction: d.direction, originalAmount: d.original_amount })).sort((a, b) => a.name.localeCompare(b.name)),
      [...shareAmounts]
        .map(([name, amount]) => ({ name, direction: "advanced", originalAmount: amount }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      `代墊付款「${title}」的代墊往來不符`,
    );

    this.transactions[title] = { id: transactionId, version: stored.version };
    this.debts[title] ??= {};
    for (const debt of debts) this.debts[title][debt.name] = { id: debt.debt_id, version: debt.version };
  },
);

// T028 `"{項目}" 已有 {日期} 的代墊退款 {金額}，分配如下：`
// 對代墊付款 POST /transactions/{id}/refunds，`自己` 列為 selfAmount，其他列依 world.debts[項目][對象] 的分攤往來分配；
// 對象多還（分配 > 往來剩餘）時應已建立 refund_payable 往來，回寫到 world.debts[項目][`${對象}:退款應退還`]。
Given(
  "{string} 已有 {date} 的代墊退款 {amount}，分配如下：",
  async function (this: LedgerWorld, title: string, refundDate: string, amount: number, table: DataTable) {
    const user = await this.user();
    const transaction = this.transactions[title];
    if (!transaction) throw new Error(`找不到代墊付款「${title}」，請先以 Given 建立`);

    let selfAmount = 0;
    const allocations: { name: string; debtId: string; amount: number }[] = [];
    for (const row of table.hashes()) {
      const name = blankToUndefined(row["分配"]);
      if (!name) throw new Error("分配為必填");
      const allocationAmount = parseAmount(row["金額"] ?? "");
      if (name === "自己") {
        selfAmount += allocationAmount;
        continue;
      }
      let debtId = this.debts[title]?.[name]?.id;
      if (!debtId) {
        const [found] = await query<{ debt_id: string }>(
          `SELECT d.debt_id FROM debts d JOIN counterparties c ON c.counterparty_id = d.counterparty_id
            WHERE d.ledger_id = $1 AND d.source_transaction_id = $2 AND d.direction = 'advanced' AND c.name = $3
            ORDER BY c.created_at LIMIT 1`,
          [user.ledgerId, transaction.id, name],
        );
        debtId = found?.debt_id;
      }
      if (!debtId) throw new Error(`「${title}」沒有對「${name}」的代墊分攤往來`);
      allocations.push({ name, debtId, amount: allocationAmount });
    }

    const response = await apiRequest("POST", `/transactions/${transaction.id}/refunds`, {
      cookie: user.cookie,
      body: {
        refundDate,
        amount,
        selfAmount,
        allocations: allocations.map(({ debtId, amount: value }) => ({ debtId, amount: value })),
      },
    });
    assert.equal(response.status, 201, `記「${title}」的代墊退款失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const refundId: string = response.body.refund.refundId;

    // 權威狀態落地：refunds、refund_allocations 已寫入；多還的部分已建立 refund_payable 往來。
    const [stored] = await query<{ amount: number; self_amount: number; refund_date: string }>(
      `SELECT amount, self_amount, to_char(refund_date, 'YYYY-MM-DD') AS refund_date FROM refunds WHERE refund_id = $1 AND ledger_id = $2 AND transaction_id = $3`,
      [refundId, user.ledgerId, transaction.id],
    );
    assert.deepEqual(stored, { amount, self_amount: selfAmount, refund_date: refundDate }, `「${title}」的代墊退款權威狀態不符`);

    const storedAllocations = await query<{
      debt_id: string;
      amount: number;
      offset_amount: number;
      overpaid_debt_id: string | null;
      overpaid_direction: string | null;
      overpaid_original: number | null;
      overpaid_source_refund: string | null;
      overpaid_version: number | null;
    }>(
      `SELECT ra.debt_id, ra.amount, ra.offset_amount, ra.overpaid_debt_id,
              od.direction::text AS overpaid_direction, od.original_amount AS overpaid_original,
              od.source_refund_id AS overpaid_source_refund, od.version AS overpaid_version
         FROM refund_allocations ra LEFT JOIN debts od ON od.debt_id = ra.overpaid_debt_id
        WHERE ra.refund_id = $1 AND ra.ledger_id = $2`,
      [refundId, user.ledgerId],
    );
    assert.equal(storedAllocations.length, allocations.length, `「${title}」的退款分配列數不符`);

    this.debts[title] ??= {};
    for (const allocation of allocations) {
      const storedAllocation = storedAllocations.find((item) => item.debt_id === allocation.debtId);
      assert.ok(storedAllocation, `「${title}」沒有分給「${allocation.name}」的退款分配`);
      assert.equal(storedAllocation.amount, allocation.amount, `「${title}」分給「${allocation.name}」的金額不符`);
      const overpaid = storedAllocation.amount - storedAllocation.offset_amount;
      if (overpaid > 0) {
        assert.ok(storedAllocation.overpaid_debt_id, `「${allocation.name}」多還 ${overpaid}，應建立退款應退還往來`);
        assert.equal(storedAllocation.overpaid_direction, "refund_payable");
        assert.equal(storedAllocation.overpaid_original, overpaid, `「${allocation.name}」的退款應退還原始金額不符`);
        assert.equal(storedAllocation.overpaid_source_refund, refundId);
        this.debts[title][`${allocation.name}:退款應退還`] = {
          id: storedAllocation.overpaid_debt_id,
          version: storedAllocation.overpaid_version ?? undefined,
        };
      } else {
        assert.equal(storedAllocation.overpaid_debt_id, null, `「${allocation.name}」未多還，不應建立退款應退還往來`);
      }
    }

    // 回寫：world.refunds[項目] 依日期排列；記退款會讓原消費版本遞增，同步更新以供後續 If-Match。
    const refunds = (this.refunds[title] ??= []);
    refunds.push({ id: refundId, refundDate, amount });
    refunds.sort((a, b) => String(a.refundDate).localeCompare(String(b.refundDate)));
    const updatedVersion = response.body.transaction?.version;
    if (typeof updatedVersion === "number") transaction.version = updatedVersion;
  },
);

// T020 `"{使用者}" 已在 {日期} 收回 "{對象}" 那筆借出 {金額}`
// 對 world.debts[對象] 中方向 lent 的往來呼叫 POST /debts/{debtId}/settlements；權威狀態：settlements 新增一筆。
// 回寫 world.settlements[對象]（依結清日期排列），並更新該往來在 world 的版本。
Given(
  "{string} 已在 {date} 收回 {string} 那筆借出 {amount}",
  async function (this: LedgerWorld, userName: string, settledOn: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的往來，無法收回借出`);

    const lentDebts = await query<{ debt_id: string; occurred_on: string }>(
      `SELECT debt_id, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on FROM debts
        WHERE ledger_id = $1 AND direction = 'lent' AND debt_id = ANY($2::uuid[])
        ORDER BY occurred_on DESC, created_at DESC`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    // 同對象多筆借出時，取結清日期當天或之前最近發生的那筆。
    const target = lentDebts.find((debt) => debt.occurred_on <= settledOn) ?? lentDebts[0];
    assert.ok(target, `world.debts「${counterpartyName}」中沒有方向 lent 的借出`);
    const debtRef = refs.find((ref) => ref.id === target.debt_id)!;

    const before = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, target.debt_id],
    );
    const response = await apiRequest("POST", `/debts/${target.debt_id}/settlements`, {
      cookie: user.cookie,
      body: { amount, settledOn },
    });
    assert.equal(
      response.status,
      201,
      `收回「${counterpartyName}」借出失敗（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const beforeIds = new Set(before.map((row) => row.settlement_id));
    const added = (
      await query<{ settlement_id: string; settled_on: string; amount: number }>(
        `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount FROM settlements
          WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, target.debt_id],
      )
    ).filter((row) => !beforeIds.has(row.settlement_id));
    assert.equal(added.length, 1, `收回「${counterpartyName}」借出應新增一筆 settlements，實際 ${added.length} 筆`);
    const [settlement] = added;
    assert.deepEqual(
      { settledOn: settlement.settled_on, amount: settlement.amount },
      { settledOn, amount },
      `收回「${counterpartyName}」借出的結清權威狀態不符`,
    );

    const [debt] = await query<{ version: number }>(`SELECT version FROM debts WHERE debt_id = $1 AND ledger_id = $2`, [
      target.debt_id,
      user.ledgerId,
    ]);
    debtRef.version = debt.version;

    const existing = this.settlements[counterpartyName];
    assert.ok(existing === undefined || Array.isArray(existing), `world.settlements「${counterpartyName}」不是借出／借入的結清清單`);
    const list = existing ?? [];
    list.push({ id: settlement.settlement_id, debtId: target.debt_id, settledOn, amount, direction: "lent" });
    list.sort((a, b) => String(a.settledOn).localeCompare(String(b.settledOn)));
    this.settlements[counterpartyName] = list;
  },
);

// T021 `"{使用者}" 已在 {日期} 歸還 "{對象}" 那筆借入 {金額}`
// 對 world.debts[對象] 中方向 borrowed 的往來呼叫 POST /debts/{debtId}/settlements；權威狀態：settlements 新增一筆。
// 回寫 world.settlements[對象]（與收回借出同一個依結清日期排列的陣列），並更新該往來在 world 的版本。
Given(
  "{string} 已在 {date} 歸還 {string} 那筆借入 {amount}",
  async function (this: LedgerWorld, userName: string, settledOn: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的往來，無法歸還借入`);

    const borrowedDebts = await query<{ debt_id: string; occurred_on: string }>(
      `SELECT debt_id, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on FROM debts
        WHERE ledger_id = $1 AND direction = 'borrowed' AND debt_id = ANY($2::uuid[])
        ORDER BY occurred_on DESC, created_at DESC`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    // 同對象多筆借入時，取結清日期當天或之前最近發生的那筆。
    const target = borrowedDebts.find((debt) => debt.occurred_on <= settledOn) ?? borrowedDebts[0];
    assert.ok(target, `world.debts「${counterpartyName}」中沒有方向 borrowed 的借入`);
    const debtRef = refs.find((ref) => ref.id === target.debt_id)!;

    const before = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, target.debt_id],
    );
    const response = await apiRequest("POST", `/debts/${target.debt_id}/settlements`, {
      cookie: user.cookie,
      body: { amount, settledOn },
    });
    assert.equal(
      response.status,
      201,
      `歸還「${counterpartyName}」借入失敗（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const beforeIds = new Set(before.map((row) => row.settlement_id));
    const added = (
      await query<{ settlement_id: string; settled_on: string; amount: number }>(
        `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount FROM settlements
          WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, target.debt_id],
      )
    ).filter((row) => !beforeIds.has(row.settlement_id));
    assert.equal(added.length, 1, `歸還「${counterpartyName}」借入應新增一筆 settlements，實際 ${added.length} 筆`);
    const [settlement] = added;
    assert.deepEqual(
      { settledOn: settlement.settled_on, amount: settlement.amount },
      { settledOn, amount },
      `歸還「${counterpartyName}」借入的結清權威狀態不符`,
    );

    const [debt] = await query<{ version: number }>(`SELECT version FROM debts WHERE debt_id = $1 AND ledger_id = $2`, [
      target.debt_id,
      user.ledgerId,
    ]);
    debtRef.version = debt.version;

    const existing = this.settlements[counterpartyName];
    assert.ok(existing === undefined || Array.isArray(existing), `world.settlements「${counterpartyName}」不是借出／借入的結清清單`);
    const list = existing ?? [];
    list.push({ id: settlement.settlement_id, debtId: target.debt_id, settledOn, amount, direction: "borrowed" });
    list.sort((a, b) => String(a.settledOn).localeCompare(String(b.settledOn)));
    this.settlements[counterpartyName] = list;
  },
);

// T031 `固定支出 "{名稱}" 的 {月份}那一期已由支出 "{項目}" 入帳`
// 把該月份換算為計畫的 sequence，呼叫 POST /plans/{planId}/periods/{sequence}/link 連結 world.transactions[項目]；
// 權威狀態：plan_periods 該期 posted、transaction_id = 該支出。回寫 world.periods[名稱][月份]。
Given(
  "固定支出 {string} 的 {month}那一期已由支出 {string} 入帳",
  async function (this: LedgerWorld, planName: string, month: string, title: string) {
    const user = await this.user();
    const plan = this.plans[planName];
    if (!plan) throw new Error(`找不到固定支出「${planName}」，請先以 Given 建立`);
    const transaction = this.transactions[title];
    if (!transaction) throw new Error(`找不到支出「${title}」，請先以 Given 建立`);

    const sequence = await fixedPlanSequenceForMonth(user.ledgerId, plan.id, month);
    const response = await apiRequest("POST", `/plans/${plan.id}/periods/${sequence}/link`, {
      cookie: user.cookie,
      body: { transactionId: transaction.id },
    });
    assert.equal(
      response.status,
      200,
      `把「${title}」連到固定支出「${planName}」${month} 那一期失敗（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const [period] = await query<{ period_id: string; status: string; transaction_id: string | null }>(
      `SELECT period_id, status::text AS status, transaction_id FROM plan_periods
        WHERE plan_id = $1 AND ledger_id = $2 AND sequence = $3`,
      [plan.id, user.ledgerId, sequence],
    );
    assert.ok(period, `固定支出「${planName}」${month} 那一期（第 ${sequence} 期）不存在`);
    assert.deepEqual(
      { status: period.status, transactionId: period.transaction_id },
      { status: "posted", transactionId: transaction.id },
      `固定支出「${planName}」${month} 那一期的權威狀態不符`,
    );

    // 連結後以資料庫目前版本更新交易識別的版本，讓後續修改帶到目前的 If-Match。
    const [stored] = await query<{ version: number }>(
      `SELECT version FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transaction.id, user.ledgerId],
    );
    if (stored) transaction.version = stored.version;

    (this.periods[planName] ??= {})[month] = { id: period.period_id, sequence };
  },
);

// T032 `"{項目}" 是由 "{付款來源}" 帳單中 "{摘要}" 這一列補記的支出`
// 以只含該列（2026-10-15、450）的合成 CSV 上傳並確認，再把該列補記為分類「書籍」、項目 = 項目的支出。
Given(
  "{string} 是由 {string} 帳單中 {string} 這一列補記的支出",
  async function (this: LedgerWorld, title: string, sourceName: string, description: string) {
    const user = await this.user();
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);

    const csv = buildCsv(["交易日", "消費金額", "商店"], [["2026-10-15", "450", description]]);
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    form.set("columnMapping", JSON.stringify({ date: "交易日", amount: "消費金額", description: "商店" }));
    form.set("file", new Blob([csv], { type: "text/csv" }), `${sourceName}-帳單.csv`);
    const started = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    assert.equal(started.status, 201, `上傳「${sourceName}」帳單失敗（${started.status}）：${JSON.stringify(started.body)}`);
    const batchId: string = started.body.batchId;

    const confirmed = await apiRequest("POST", `/statement-imports/${batchId}/confirm`, { cookie: user.cookie });
    assert.equal(confirmed.status, 200, `確認「${sourceName}」帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);
    const row = (confirmed.body.rows as Array<{ rowId: string; description: string }>).find(
      (candidate) => candidate.description === description,
    );
    assert.ok(row, `確認後找不到帳單列「${description}」`);

    const categoryId = await ensureCategory(user.ledgerId, "書籍");
    const backfilled = await apiRequest("POST", `/statement-imports/${batchId}/rows/${row.rowId}/backfill`, {
      cookie: user.cookie,
      body: { categoryId, title },
    });
    assert.equal(backfilled.status, 201, `補記帳單列「${description}」失敗（${backfilled.status}）：${JSON.stringify(backfilled.body)}`);
    const transactionId: string | undefined = backfilled.body.transaction?.transactionId ?? backfilled.body.row?.transactionId;
    assert.ok(transactionId, `補記帳單列「${description}」沒有回傳交易`);

    const [stored] = await query<{ status: string; transaction_id: string | null; channel: string | null; version: number | null }>(
      `SELECT r.status::text AS status, r.transaction_id, t.created_via::text AS channel, t.version
         FROM statement_import_rows r
         LEFT JOIN transactions t ON t.transaction_id = r.transaction_id AND t.ledger_id = r.ledger_id
        WHERE r.row_id = $1 AND r.ledger_id = $2`,
      [row.rowId, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到帳單列「${description}」`);
    assert.equal(stored.status, "backfilled", `帳單列「${description}」應為 backfilled`);
    assert.equal(stored.transaction_id, transactionId, `帳單列「${description}」的 transaction_id 應指向新支出`);
    assert.equal(stored.channel, "csv", `補記的支出「${title}」來源應為 csv`);

    this.transactions[title] = { id: transactionId, version: stored.version ?? undefined };
    this.importRows[description] = { id: row.rowId, batchId, paymentSource: sourceName };
  },
);

// T017 `"{對象}" 已還 "{項目}" 的代墊 {金額}`
// 對 world.debts[項目][對象]（代墊或他人代付的往來）呼叫 POST /debts/{debtId}/settlements，結清日期預設為今天（取 GET /debts 的 asOf，即伺服器時鐘的 Asia/Taipei 今天）。
// 權威狀態：settlements 新增一筆，往來剩餘依結清推導（剩餘 = 結清前剩餘 − 金額）。回寫 world.settlements[項目][對象]，並更新該往來在 world 的版本。
Given(
  "{string} 已還 {string} 的代墊 {amount}",
  async function (this: LedgerWorld, counterpartyName: string, title: string, amount: number) {
    const user = await this.user();
    const debtRef = this.debts[title]?.[counterpartyName];
    assert.ok(debtRef, `world.debts 沒有「${title}」對「${counterpartyName}」的往來，請先以 Given 建立代墊付款或他人代付`);

    const board = await apiRequest("GET", "/debts", { cookie: user.cookie });
    assert.equal(board.status, 200, `取得往來看板失敗（${board.status}）：${JSON.stringify(board.body)}`);
    const settledOn = parseDate(String(board.body.asOf));

    const detailBefore = await apiRequest("GET", `/debts/${debtRef.id}`, { cookie: user.cookie });
    assert.equal(detailBefore.status, 200, `取得「${title}」對「${counterpartyName}」的往來失敗（${detailBefore.status}）`);
    const remainingBefore: number = detailBefore.body.remainingAmount;

    const before = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debtRef.id],
    );
    const response = await apiRequest("POST", `/debts/${debtRef.id}/settlements`, {
      cookie: user.cookie,
      body: { amount, settledOn },
    });
    assert.equal(
      response.status,
      201,
      `「${counterpartyName}」還「${title}」的代墊失敗（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const beforeIds = new Set(before.map((row) => row.settlement_id));
    const added = (
      await query<{ settlement_id: string; settled_on: string; amount: number }>(
        `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount FROM settlements
          WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, debtRef.id],
      )
    ).filter((row) => !beforeIds.has(row.settlement_id));
    assert.equal(added.length, 1, `「${counterpartyName}」還「${title}」的代墊應新增一筆 settlements，實際 ${added.length} 筆`);
    const [settlement] = added;
    assert.deepEqual(
      { settledOn: settlement.settled_on, amount: settlement.amount },
      { settledOn, amount },
      `「${counterpartyName}」還「${title}」的結清權威狀態不符`,
    );
    assert.equal(
      response.body.remainingAmount,
      remainingBefore - amount,
      `「${counterpartyName}」還「${title}」後的往來剩餘未依結清推導`,
    );

    const [debt] = await query<{ version: number }>(`SELECT version FROM debts WHERE debt_id = $1 AND ledger_id = $2`, [
      debtRef.id,
      user.ledgerId,
    ]);
    debtRef.version = debt.version;

    const existing = this.settlements[title];
    assert.ok(existing === undefined || !Array.isArray(existing), `world.settlements「${title}」不是代墊的結清對照`);
    const byCounterparty: Record<string, typeof debtRef> = existing ?? {};
    byCounterparty[counterpartyName] = { id: settlement.settlement_id, debtId: debtRef.id, settledOn, amount };
    this.settlements[title] = byCounterparty;
  },
);

// T043 `帳上名為 "{項目}" 的收支共 {筆數} 筆`
// 必查權威狀態：transactions 中該帳本、項目（title）= 項目的列數 = 筆數（收支為硬刪除，現存列即未刪除）。
// 再讀確認：GET /records?q=項目 逐頁讀完，排除往來列與只因備註／對象／付款來源命中的收支後，項目相同的收支筆數一致。
Then("帳上名為 {string} 的收支共 {int} 筆", async function (this: LedgerWorld, title: string, expectedCount: number) {
  const user = await this.user();

  const stored = await query<{ transaction_date: string }>(
    `SELECT to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date FROM transactions WHERE ledger_id = $1 AND title = $2`,
    [user.ledgerId, title],
  );
  assert.equal(stored.length, expectedCount, `transactions 中項目「${title}」的收支筆數不符`);

  let listed = 0;
  const months = [...new Set(stored.map((row) => row.transaction_date.slice(0, 7)))];
  for (const month of months) {
    const response = await apiRequest("GET", "/records", { cookie: user.cookie, query: { q: title, month, limit: 100 } });
    assert.equal(response.status, 200, `搜尋紀錄「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const items: Array<{ recordType: string; transaction?: { title?: string } | null }> = response.body.items ?? [];
    listed += items.filter((item) => item.recordType !== "debt" && item.transaction?.title === title).length;
  }
  assert.equal(listed, expectedCount, `GET /records?q=${title} 中項目「${title}」的收支筆數不符`);
});

// T034 `帳本內容與操作前相同`
// 必查權威狀態：再取一次帳本快照，與 world.beforeSnapshot 逐表比對（列數、欄位值與 version 都相同）；不得新增、修改或刪除任何帳務列。
Then("帳本內容與操作前相同", async function (this: LedgerWorld) {
  const before = this.beforeSnapshot;
  assert.ok(before, "尚未取得操作前快照（world.beforeSnapshot 為空），請確認 When 已在送出前取快照");
  const user = await this.user();
  const after = await takeSnapshot(user.ledgerId);

  const changed = (changedTables(before, after) as (keyof Snapshot)[]).filter(
    (table) => table !== "data_imports" && table !== "data_import_mappings",
  );
  const detail = changed
    .map((table) => `${table}：操作前 ${before[table].length} 列，操作後 ${after[table].length} 列`)
    .join("；");
  assert.deepEqual(changed, [], `帳本內容與操作前不同（${detail}）`);
});

// T039 `帳上的收支筆數與操作前相同`
// 必查權威狀態：transactions 列數與 world.beforeSnapshot 相同，且沒有新的交易識別；
// 再讀確認：GET /records 的收支（income + expense）筆數與操作前相同；不得因本次操作新增或刪除任何收支。
Then("帳上的收支筆數與操作前相同", async function (this: LedgerWorld) {
  const before = this.beforeSnapshot;
  assert.ok(before, "尚未取得操作前快照（world.beforeSnapshot 為空），請確認 When 已在送出前取快照");
  const user = await this.user();

  const beforeIds = new Set(before.transactions.map((row) => String(row.transaction_id)));
  const afterRows = await query<{ transaction_id: string }>(
    `SELECT transaction_id::text AS transaction_id FROM transactions WHERE ledger_id = $1::uuid`,
    [user.ledgerId],
  );
  const addedIds = afterRows.map((row) => row.transaction_id).filter((id) => !beforeIds.has(id));
  assert.deepEqual(addedIds, [], `帳上出現操作前沒有的收支識別：${addedIds.join("、")}`);
  assert.equal(afterRows.length, beforeIds.size, `收支筆數與操作前不同（操作前 ${beforeIds.size} 筆，操作後 ${afterRows.length} 筆）`);

  let recordCount = 0;
  const months = [...new Set(before.transactions.map((row) => {
    const date = row.transaction_date instanceof Date ? row.transaction_date : new Date(String(row.transaction_date));
    return date.toISOString().slice(0, 7);
  }))];
  for (const month of months) {
    for (const recordType of ["income", "expense"] as const) {
      const response = await apiRequest("GET", "/records", { cookie: user.cookie, query: { recordType, month } });
      assert.equal(response.status, 200, `GET /records?recordType=${recordType}&month=${month} 失敗（${response.status}）：${JSON.stringify(response.body)}`);
      // 002 起支出查詢會含退款列，收支筆數只數 income／expense 列。
      const items = (response.body.items ?? []) as Array<{ recordType?: string }>;
      recordCount += items.filter((item) => item.recordType === "income" || item.recordType === "expense").length;
    }
  }
  assert.equal(recordCount, beforeIds.size, `GET /records 的收支筆數為 ${recordCount}，操作前為 ${beforeIds.size}`);
});

// T030 `"{使用者}" 有分期 "{名稱}"：總金額 {金額}、{期數} 期、從 {月份}開始、分類 "{分類}"，已處理 {已處理期數} 期`
// POST /plans/installments；每期金額交由系統均分（不帶 periodAmounts），付款來源預設「主要信用卡」。
// 已處理期數 > 0 時以接續方式建立且不補建（carryOver.backfillTransactions = false）。
// 權威狀態：plans 一筆 installment；plan_periods 全部具體化，前 N 期 posted、carried_over、沒有交易。
Given(
  "{string} 有分期 {string}：總金額 {amount}、{int} 期、從 {month}開始、分類 {string}，已處理 {int} 期",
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
    const sourceName = "主要信用卡";
    // dsl.md 未指定每期扣款日；以月底日期作為此 Given 的預設排程。
    const dayOfMonth = 31;
    const body: Record<string, unknown> = {
      name: planName,
      totalAmount,
      totalPeriods,
      startMonth,
      dayOfMonth,
      categoryId: await ensureCategory(user.ledgerId, categoryName, "expense"),
      paymentSourceId: await ensurePaymentSource(user.ledgerId, sourceName),
      paymentMethod: "credit_card",
    };
    if (processedPeriods > 0) body.carryOver = { processedPeriods, backfillTransactions: false };

    const response = await apiRequest("POST", "/plans/installments", { cookie: user.cookie, body });
    assert.equal(response.status, 201, `建立分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const planId: string = response.body.planId;

    const [stored] = await query<{ kind: string; total_amount: number; total_periods: number; version: number }>(
      `SELECT kind::text AS kind, total_amount, total_periods, version FROM plans WHERE plan_id = $1 AND ledger_id = $2`,
      [planId, user.ledgerId],
    );
    assert.ok(stored, `plans 找不到分期「${planName}」`);
    assert.deepEqual(
      { kind: stored.kind, totalAmount: stored.total_amount, totalPeriods: stored.total_periods },
      { kind: "installment", totalAmount, totalPeriods },
      `分期「${planName}」的權威狀態不符`,
    );

    const periods = await query<{ sequence: number; status: string; posting_method: string | null; transaction_id: string | null }>(
      `SELECT sequence, status::text AS status, posting_method::text AS posting_method, transaction_id
         FROM plan_periods WHERE plan_id = $1 AND ledger_id = $2 ORDER BY sequence`,
      [planId, user.ledgerId],
    );
    assert.deepEqual(
      periods.map((period) => period.sequence),
      Array.from({ length: totalPeriods }, (_, index) => index + 1),
      `分期「${planName}」的 plan_periods 應具體化全部 ${totalPeriods} 期`,
    );
    for (const period of periods) {
      const actual = { status: period.status, postingMethod: period.posting_method, transactionId: period.transaction_id };
      if (period.sequence <= processedPeriods) {
        assert.deepEqual(
          actual,
          { status: "posted", postingMethod: "carried_over", transactionId: null },
          `分期「${planName}」第 ${period.sequence} 期應以接續標記為已入帳且沒有交易`,
        );
      } else {
        assert.notEqual(period.status, "posted", `分期「${planName}」第 ${period.sequence} 期不應已入帳`);
      }
    }

    this.plans[planName] = { id: planId, version: stored.version, kind: "installment" };
  },
);

// T040 `"{對象}" 沒有任何往來`
// 必查：再讀確認 GET /debts?counterpartyId=（status=all，含已結清）的待收回與待歸還列表皆為空；權威狀態 debts 中該對象沒有任何列。
// 對象取 world.counterparties[對象]，否則取帳本中最早建立的同名對象；帳本中沒有此對象時，改以 GET /debts?status=all 確認沒有該名稱的往來。
Then("{string} 沒有任何往來", async function (this: LedgerWorld, counterpartyName: string) {
  const user = await this.user();
  let counterpartyId = this.counterparties[counterpartyName]?.id;
  if (!counterpartyId) {
    const [found] = await query<{ counterparty_id: string }>(
      `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
      [user.ledgerId, counterpartyName],
    );
    counterpartyId = found?.counterparty_id;
  }

  const response = await apiRequest("GET", "/debts", {
    cookie: user.cookie,
    query: { counterpartyId, status: "all" },
  });
  const dump = JSON.stringify(response.body);
  assert.equal(response.status, 200, `查詢「${counterpartyName}」的往來失敗（${response.status}）：${dump}`);
  type BoardDebt = { debtId: string; counterparty?: { counterpartyId: string; name: string } };
  const items: BoardDebt[] = [...(response.body?.receivable?.items ?? []), ...(response.body?.payable?.items ?? [])];
  const listed = counterpartyId ? items : items.filter((item) => item.counterparty?.name === counterpartyName);
  assert.deepEqual(
    listed.map((item) => item.debtId),
    [],
    `GET /debts 仍列出「${counterpartyName}」的往來：${dump}`,
  );

  if (counterpartyId) {
    const stored = await query<{ debt_id: string }>(
      `SELECT debt_id FROM debts WHERE ledger_id = $1 AND counterparty_id = $2`,
      [user.ledgerId, counterpartyId],
    );
    assert.deepEqual(
      stored.map((row) => row.debt_id),
      [],
      `debts 仍有「${counterpartyName}」的 ${stored.length} 筆往來`,
    );
  }
});

// T035 `"{使用者}" 的 {月份}收支如下：`
// 必查再讀確認：GET /overview?month= 的 totals（本月支出 = expense、本月收入 = income、本月淨收支 = net、退款 = refunds）
// 與 GET /analysis 該月（fromMonth = toMonth = 月份）同口徑數字一致；`{分類} 淨支出` 取分析的分類分布（byCategory.expense）。
// 權威狀態：以 transactions、refunds、refund_allocations 依記帳日期／退款日期所屬月份重算，與表格一致。
const MONTH_TOTAL_FIELDS: Record<string, "expense" | "income" | "net" | "refunds"> = {
  本月支出: "expense",
  本月收入: "income",
  本月淨收支: "net",
  退款: "refunds",
};

Then("{string} 的 {month}收支如下：", async function (this: LedgerWorld, userName: string, month: string, table: DataTable) {
  const user = await this.user(userName);
  const rows = table.hashes().map((row) => {
    const item = blankToUndefined(row["項目"]);
    if (!item) throw new Error("項目為必填");
    const categoryName = /^(.+?)\s*淨支出$/.exec(item)?.[1]?.trim();
    if (!(item in MONTH_TOTAL_FIELDS) && !categoryName) {
      throw new Error(`不支援的項目「${item}」：只接受本月支出、本月收入、本月淨收支、退款或「{分類} 淨支出」`);
    }
    return { item, categoryName: item in MONTH_TOTAL_FIELDS ? undefined : categoryName, amount: parseAmount(row["金額"] ?? "") };
  });

  const overview = await apiRequest("GET", "/overview", { cookie: user.cookie, query: { month } });
  assert.equal(overview.status, 200, `讀取 ${month} 總覽失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
  const analysis = await apiRequest("GET", "/analysis", { cookie: user.cookie, query: { fromMonth: month, toMonth: month } });
  assert.equal(analysis.status, 200, `讀取 ${month} 分析失敗（${analysis.status}）：${JSON.stringify(analysis.body)}`);
  const overviewTotals = overview.body?.totals;
  assert.ok(overviewTotals, `${month} 總覽缺少 totals：${JSON.stringify(overview.body)}`);
  const analysisMonth = (analysis.body?.monthly as Array<Record<string, unknown>> | undefined)?.find((entry) => entry.month === month);
  assert.ok(analysisMonth, `${month} 分析缺少該月的 monthly 統計：${JSON.stringify(analysis.body)}`);
  const byCategory = (analysis.body?.byCategory ?? []) as Array<{ key: string | null; label: string; expense: number }>;

  // 權威狀態：依 Asia/Taipei 月份（記帳日期、退款日期皆為日期欄位）重算；自己的退款 = 退款金額 − Σ 分給對象的分配。
  const monthStart = `${month}-01`;
  const inMonth = (column: string) => `${column} >= $2::date AND ${column} < ($2::date + interval '1 month')::date`;
  const selfRefundSql = `r.amount - COALESCE((SELECT SUM(ra.amount) FROM refund_allocations ra WHERE ra.refund_id = r.refund_id AND ra.ledger_id = r.ledger_id), 0)`;
  const [dbTotals] = await query<{ gross_expense: number; refunds: number; income: number }>(
    `SELECT
       (SELECT COALESCE(SUM(t.amount), 0)::int FROM transactions t
         WHERE t.ledger_id = $1 AND t.kind IN ('expense', 'split_payment', 'paid_by_other') AND ${inMonth("t.transaction_date")}) AS gross_expense,
       (SELECT COALESCE(SUM(${selfRefundSql}), 0)::int FROM refunds r
         WHERE r.ledger_id = $1 AND ${inMonth("r.refund_date")}) AS refunds,
       (SELECT COALESCE(SUM(t.amount), 0)::int FROM transactions t
         WHERE t.ledger_id = $1 AND t.kind = 'income' AND ${inMonth("t.transaction_date")}) AS income`,
    [user.ledgerId, monthStart],
  );
  const dbExpense = dbTotals.gross_expense - dbTotals.refunds;
  const dbMonth: Record<string, number> = {
    expense: dbExpense,
    income: dbTotals.income,
    net: dbTotals.income - dbExpense,
    refunds: dbTotals.refunds,
  };

  const expected: Record<string, number> = {};
  const presented: Record<string, number | undefined> = {};
  const fromAnalysis: Record<string, number | undefined> = {};
  const recomputed: Record<string, number> = {};
  for (const row of rows) {
    expected[row.item] = row.amount;
    if (!row.categoryName) {
      const field = MONTH_TOTAL_FIELDS[row.item];
      presented[row.item] = overviewTotals[field];
      fromAnalysis[row.item] = analysisMonth[field] as number | undefined;
      recomputed[row.item] = dbMonth[field];
      continue;
    }

    const categoryIds = (
      await query<{ category_id: string }>(
        `SELECT category_id FROM categories WHERE ledger_id = $1 AND name = $2 AND kind = 'expense'`,
        [user.ledgerId, row.categoryName],
      )
    ).map((category) => category.category_id);
    const matched = byCategory.filter((entry) => (entry.key !== null && categoryIds.includes(entry.key)) || entry.label === row.categoryName);
    // 該月沒有此分類的消費或退款時，分析不列此分類，視為 0。
    const analysisValue = matched.reduce((sum, entry) => sum + entry.expense, 0);
    presented[row.item] = analysisValue;
    fromAnalysis[row.item] = analysisValue;

    const [dbCategory] = await query<{ spent: number; refunded: number }>(
      `SELECT
         (SELECT COALESCE(SUM(t.amount), 0)::int FROM transactions t
           JOIN categories c ON c.category_id = t.category_id AND c.ledger_id = t.ledger_id
           WHERE t.ledger_id = $1 AND c.name = $3 AND c.kind = 'expense'
             AND t.kind IN ('expense', 'split_payment', 'paid_by_other') AND ${inMonth("t.transaction_date")}) AS spent,
         (SELECT COALESCE(SUM(${selfRefundSql}), 0)::int FROM refunds r
           JOIN transactions t ON t.transaction_id = r.transaction_id AND t.ledger_id = r.ledger_id
           JOIN categories c ON c.category_id = t.category_id AND c.ledger_id = t.ledger_id
           WHERE r.ledger_id = $1 AND c.name = $3 AND c.kind = 'expense' AND ${inMonth("r.refund_date")}) AS refunded`,
      [user.ledgerId, monthStart, row.categoryName],
    );
    recomputed[row.item] = dbCategory.spent - dbCategory.refunded;
  }

  assert.deepEqual(presented, expected, `「${userName}」${month} 的收支（總覽 totals／分析分類分布）與表格不符`);
  assert.deepEqual(fromAnalysis, expected, `「${userName}」${month} 的分析數字與總覽口徑不一致`);
  assert.deepEqual(recomputed, expected, `「${userName}」${month} 以帳務表重算的收支與表格不符`);
});

// T037 `待收回合計為 {待收回}，待歸還合計為 {待歸還}`
// 再讀確認：GET /debts（預設 open）的 receivable.total／payable.total 與 GET /overview 的 debtSummary.receivableTotal／payableTotal 都等於這兩個數字。
// 權威狀態：未結清往來（剩餘 = 原始金額 − Σ 結清 − Σ 退款抵減 > 0）依方向分類加總剩餘：lent、advanced 為待收回；borrowed、paid_by_other、refund_payable 為待歸還。
Then("待收回合計為 {amount}，待歸還合計為 {amount}", async function (this: LedgerWorld, receivable: number, payable: number) {
  const user = await this.user();

  const board = await apiRequest("GET", "/debts", { cookie: user.cookie });
  assert.equal(board.status, 200, `GET /debts 失敗（${board.status}）：${JSON.stringify(board.body)}`);
  assert.equal(board.body?.receivable?.total, receivable, `GET /debts 的待收回合計應為 ${receivable}`);
  assert.equal(board.body?.payable?.total, payable, `GET /debts 的待歸還合計應為 ${payable}`);

  const overview = await apiRequest("GET", "/overview", { cookie: user.cookie });
  assert.equal(overview.status, 200, `GET /overview 失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
  assert.equal(overview.body?.debtSummary?.receivableTotal, receivable, `GET /overview 的 debtSummary.receivableTotal 應為 ${receivable}`);
  assert.equal(overview.body?.debtSummary?.payableTotal, payable, `GET /overview 的 debtSummary.payableTotal 應為 ${payable}`);

  const [stored] = await query<{ receivable: number; payable: number }>(
    `WITH remaining AS (
       SELECT d.direction::text AS direction,
              d.original_amount
                - COALESCE((SELECT SUM(s.amount) FROM settlements s WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)
                - COALESCE((SELECT SUM(a.offset_amount) FROM refund_allocations a WHERE a.ledger_id = d.ledger_id AND a.debt_id = d.debt_id), 0)
                AS remaining
         FROM debts d
        WHERE d.ledger_id = $1::uuid
     )
     SELECT COALESCE(SUM(remaining) FILTER (WHERE direction IN ('lent', 'advanced')), 0)::int AS receivable,
            COALESCE(SUM(remaining) FILTER (WHERE direction IN ('borrowed', 'paid_by_other', 'refund_payable')), 0)::int AS payable
       FROM remaining
      WHERE remaining > 0`,
    [user.ledgerId],
  );
  assert.equal(stored.receivable, receivable, `資料庫未結清往來的待收回合計應為 ${receivable}`);
  assert.equal(stored.payable, payable, `資料庫未結清往來的待歸還合計應為 ${payable}`);
});

// T042 `"{使用者}" 的 {月份}總覽標示 "{提示}"，淨額為 {淨額}`
// 再讀確認：GET /overview?month= 的 totals.refundExceedsExpense = true 且 totals.expense = 淨額。
// 權威狀態：以 transactions 與 refunds 重算該月支出淨額（Σ 當月個人消費 − Σ 當月認列的自己退款）與淨額一致。
Then(
  "{string} 的 {month}總覽標示 {string}，淨額為 {amount}",
  async function (this: LedgerWorld, userName: string, month: string, hint: string, netExpense: number) {
    const hintFlags: Record<string, "refundExceedsExpense"> = { 退款超過當月消費: "refundExceedsExpense" };
    const flag = hintFlags[hint];
    if (!flag) throw new Error(`未知的總覽提示：${hint}`);
    const user = await this.user(userName);

    const response = await apiRequest("GET", "/overview", { cookie: user.cookie, query: { month } });
    assert.equal(response.status, 200, `讀取「${userName}」${month} 總覽失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const totals = response.body?.totals;
    assert.ok(totals && typeof totals === "object", `${month} 總覽缺少 totals：${JSON.stringify(response.body)}`);
    assert.equal(totals[flag], true, `${month} 總覽應標示「${hint}」：${JSON.stringify(totals)}`);
    assert.equal(totals.expense, netExpense, `${month} 總覽的支出淨額不符：${JSON.stringify(totals)}`);

    const [recomputed] = await query<{ gross: number; refunds: number }>(
      `SELECT
         (SELECT COALESCE(SUM(amount), 0)::int FROM transactions
           WHERE ledger_id = $1 AND kind IN ('expense', 'split_payment', 'paid_by_other')
             AND to_char(transaction_date, 'YYYY-MM') = $2) AS gross,
         (SELECT COALESCE(SUM(self_amount), 0)::int FROM refunds
           WHERE ledger_id = $1 AND to_char(refund_date, 'YYYY-MM') = $2) AS refunds`,
      [user.ledgerId, month],
    );
    assert.equal(
      recomputed.gross - recomputed.refunds,
      netExpense,
      `以 transactions 與 refunds 重算 ${month} 支出淨額不符（個人消費 ${recomputed.gross}、認列退款 ${recomputed.refunds}）`,
    );
  },
);

// T041 `回應中不含 "{使用者}" 的任何紀錄內容`
// 不該發生：world.lastResponse 的內容不含該使用者任何交易的項目、金額或識別（逐一比對 world.transactions 與該帳本 transactions 的項目與識別字串）。
Then("回應中不含 {string} 的任何紀錄內容", async function (this: LedgerWorld, ownerName: string) {
  const owner = this.users[ownerName];
  assert.ok(owner, `情境中沒有使用者「${ownerName}」`);
  const response = this.lastResponse;
  assert.ok(response, "尚未送出任何操作（world.lastResponse 為空）");

  // 該使用者帳本的全部交易（含 world.transactions 回寫中屬於此帳本者）。
  const rows = await query<{ transaction_id: string; title: string; amount: number }>(
    `SELECT transaction_id, title, amount FROM transactions WHERE ledger_id = $1`,
    [owner.ledgerId],
  );
  const owned = new Map(rows.map((row) => [row.transaction_id, { id: row.transaction_id, title: row.title, amount: row.amount }]));
  for (const [title, ref] of Object.entries(this.transactions)) {
    const record = owned.get(ref.id);
    if (record && record.title !== title) owned.set(`${ref.id}#${title}`, { ...record, title });
  }
  const records = [...owned.values()];

  // 走訪回應的每個葉節點：字串不得含項目或識別，也不得就是金額；數值不得等於金額。
  const leaks: string[] = [];
  const visit = (value: unknown, path: string): void => {
    if (typeof value === "string") {
      const lower = value.toLowerCase();
      for (const record of records) {
        if (record.title && value.includes(record.title)) leaks.push(`${path} 含項目「${record.title}」`);
        if (lower.includes(record.id.toLowerCase())) leaks.push(`${path} 含「${record.title}」的識別 ${record.id}`);
        if (record.amount !== 0 && stripThousands(value.trim()) === String(record.amount)) {
          leaks.push(`${path} 為「${record.title}」的金額 ${record.amount}`);
        }
      }
    } else if (typeof value === "number") {
      for (const record of records) {
        if (record.amount !== 0 && value === record.amount) leaks.push(`${path} 為「${record.title}」的金額 ${record.amount}`);
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
    } else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        visit(child, `${path}.${key}`);
      }
    }
  };
  visit(response.body, "body");

  assert.deepEqual(leaks, [], `回應洩漏「${ownerName}」的紀錄內容：${JSON.stringify(response.body)}`);
});

// T045 `固定支出 "{名稱}" 的 {月份}那一期為 "{狀態}"`
// 月份換算為計畫 sequence；再讀確認：GET /plans/{planId}（throughMonth 至少含該月）該期 status 一致。
// 權威狀態：plan_periods 該期 status 一致；「待處理」時 transaction_id 為 null。
// 固定支出的期可能尚未具體化（沒有 plan_periods 列），此時只接受「待處理」。
Then(
  "固定支出 {string} 的 {month}那一期為 {string}",
  async function (this: LedgerWorld, planName: string, month: string, statusText: string) {
    const statusByText: Record<string, string> = { 待處理: "pending", 已入帳: "posted", 略過: "skipped" };
    const expectedStatus = statusByText[statusText];
    if (!expectedStatus) throw new Error(`狀態必須是「待處理」「已入帳」或「略過」：${statusText}`);

    const user = await this.user();
    const plan = this.plans[planName];
    if (!plan) throw new Error(`找不到固定支出「${planName}」，請先以 Given 建立`);
    const sequence = await fixedPlanSequenceForMonth(user.ledgerId, plan.id, month);

    const response = await apiRequest("GET", `/plans/${plan.id}`, { cookie: user.cookie, query: { throughMonth: month } });
    assert.equal(response.status, 200, `查看固定支出「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const periods: Array<{ sequence: number; periodMonth: string; status: string }> = response.body?.periods ?? [];
    const apiPeriod = periods.find((period) => period.sequence === sequence);
    assert.ok(apiPeriod, `GET /plans/${plan.id} 找不到固定支出「${planName}」${month} 那一期（第 ${sequence} 期）`);
    assert.equal(apiPeriod.periodMonth, month, `固定支出「${planName}」第 ${sequence} 期的月份不符`);
    assert.equal(apiPeriod.status, expectedStatus, `GET /plans/${plan.id} 中固定支出「${planName}」${month} 那一期的狀態不符`);

    const [stored] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM plan_periods
        WHERE plan_id = $1 AND ledger_id = $2 AND sequence = $3`,
      [plan.id, user.ledgerId, sequence],
    );
    if (!stored) {
      assert.equal(expectedStatus, "pending", `固定支出「${planName}」${month} 那一期（第 ${sequence} 期）在 plan_periods 不存在`);
      return;
    }
    assert.equal(stored.status, expectedStatus, `plan_periods 中固定支出「${planName}」${month} 那一期的狀態不符`);
    if (expectedStatus === "pending") {
      assert.equal(stored.transaction_id, null, `固定支出「${planName}」${month} 那一期為待處理，不應連到交易`);
    }
  },
);

// T036 `"{對象}" 的往來如下：`
// 對象名稱可寫作 `小明（第 2 位）`，依同名對象建立順序（counterparties.created_at）取第 N 位。
// 必查再讀確認：GET /debts?counterpartyId=&status=all 回傳的該對象往來與表格逐列一致（列數相同；表格未列的往來不應存在）。
// 必查權威狀態：debts 原始金額一致，剩餘 = 原始金額 − Σ settlements − Σ refund_allocations.offset_amount。
Then("{string} 的往來如下：", async function (this: LedgerWorld, counterpartyLabel: string, table: DataTable) {
  const user = await this.user();
  const directionByText: Record<string, string> = {
    借給別人: "lent",
    向別人借: "borrowed",
    代墊: "advanced",
    他人代付: "paid_by_other",
    退款應退還: "refund_payable",
  };
  const statusByText: Record<string, string> = { 未結清: "open", 已結清: "settled" };

  // 解析「小明（第 2 位）」→ 名稱「小明」、第 2 位；未寫序號為第 1 位。
  const sameName = /^(.+?)\s*[（(]\s*第\s*(\d+)\s*位\s*[）)]$/.exec(counterpartyLabel.trim());
  const counterpartyName = sameName ? sameName[1] : counterpartyLabel.trim();
  const sameNameIndex = sameName ? Number(sameName[2]) : 1;
  const sameNameCounterparties = await query<{ counterparty_id: string }>(
    `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at, counterparty_id`,
    [user.ledgerId, counterpartyName],
  );
  const counterpartyId = sameNameCounterparties[sameNameIndex - 1]?.counterparty_id;
  assert.ok(counterpartyId, `帳本中找不到對象「${counterpartyLabel}」（同名「${counterpartyName}」共 ${sameNameCounterparties.length} 位）`);

  type ExpectedDebtRow = {
    direction: string;
    originalAmount: number;
    settledAmount?: number;
    refundOffsetAmount?: number;
    remainingAmount: number;
    status?: string;
  };
  const expected: ExpectedDebtRow[] = table.hashes().map((row) => {
    const directionText = blankToUndefined(row["方向"]);
    const direction = directionText ? directionByText[directionText] : undefined;
    if (!direction) throw new Error(`方向必須是 借給別人／向別人借／代墊／他人代付／退款應退還：${directionText}`);
    const originalText = blankToUndefined(row["原始金額"]);
    const remainingText = blankToUndefined(row["剩餘"]);
    if (!originalText || !remainingText) throw new Error("原始金額與剩餘為必填");
    const settledText = blankToUndefined(row["已結清"]);
    const offsetText = blankToUndefined(row["退款抵減"]);
    const statusText = blankToUndefined(row["狀態"]);
    const status = statusText ? statusByText[statusText] : undefined;
    if (statusText && !status) throw new Error(`狀態必須是 未結清／已結清：${statusText}`);
    return {
      direction,
      originalAmount: parseAmount(originalText),
      settledAmount: settledText === undefined ? undefined : parseAmount(settledText),
      refundOffsetAmount: offsetText === undefined ? undefined : parseAmount(offsetText),
      remainingAmount: parseAmount(remainingText),
      status,
    };
  });

  // 表格列與實際往來一對一配對（表格未指定順序，以回溯找出完整配對）。
  const matchRows = <T>(actual: T[], matches: (want: ExpectedDebtRow, got: T) => boolean): T[] | undefined => {
    const used = new Set<number>();
    const assigned: T[] = [];
    const search = (index: number): boolean => {
      if (index === expected.length) return true;
      for (let i = 0; i < actual.length; i += 1) {
        if (used.has(i) || !matches(expected[index], actual[i])) continue;
        used.add(i);
        assigned[index] = actual[i];
        if (search(index + 1)) return true;
        used.delete(i);
      }
      return false;
    };
    return actual.length === expected.length && search(0) ? assigned : undefined;
  };

  // 再讀確認：GET /debts?counterpartyId=（status=all，含已結清的往來）。
  const response = await apiRequest("GET", "/debts", { cookie: user.cookie, query: { counterpartyId, status: "all" } });
  assert.equal(response.status, 200, `查詢「${counterpartyLabel}」的往來失敗（${response.status}）：${JSON.stringify(response.body)}`);
  type BoardDebt = {
    debtId: string;
    counterparty: { counterpartyId: string };
    direction: string;
    originalAmount: number;
    settledAmount: number;
    refundOffsetAmount: number;
    remainingAmount: number;
    status: string;
  };
  const boardItems: BoardDebt[] = [...(response.body?.receivable?.items ?? []), ...(response.body?.payable?.items ?? [])];
  const otherCounterparty = boardItems.filter((item) => item.counterparty?.counterpartyId !== counterpartyId);
  assert.equal(otherCounterparty.length, 0, `GET /debts?counterpartyId= 回傳了其他對象的往來：${JSON.stringify(otherCounterparty)}`);
  const summarize = (item: BoardDebt) => ({
    direction: item.direction,
    originalAmount: item.originalAmount,
    settledAmount: item.settledAmount,
    refundOffsetAmount: item.refundOffsetAmount,
    remainingAmount: item.remainingAmount,
    status: item.status,
  });
  const matchedItems = matchRows(
    boardItems,
    (want, got) =>
      got.direction === want.direction &&
      got.originalAmount === want.originalAmount &&
      got.remainingAmount === want.remainingAmount &&
      (want.settledAmount === undefined || got.settledAmount === want.settledAmount) &&
      (want.refundOffsetAmount === undefined || got.refundOffsetAmount === want.refundOffsetAmount) &&
      (want.status === undefined || got.status === want.status),
  );
  assert.ok(
    matchedItems,
    `「${counterpartyLabel}」的往來與表格不一致\n預期：${JSON.stringify(expected)}\n實際：${JSON.stringify(boardItems.map(summarize))}`,
  );

  // 權威狀態：debts 原始金額一致，剩餘 = 原始金額 − Σ settlements − Σ 退款抵減。
  const stored = await query<{
    debt_id: string;
    direction: string;
    original_amount: number;
    settled_amount: number;
    refund_offset_amount: number;
  }>(
    `SELECT d.debt_id, d.direction::text AS direction, d.original_amount,
            COALESCE((SELECT SUM(s.amount) FROM settlements s WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
            COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0)::int AS refund_offset_amount
       FROM debts d
      WHERE d.ledger_id = $1 AND d.counterparty_id = $2`,
    [user.ledgerId, counterpartyId],
  );
  const storedSummary = stored.map((row) => ({
    debtId: row.debt_id,
    direction: row.direction,
    originalAmount: row.original_amount,
    settledAmount: row.settled_amount,
    refundOffsetAmount: row.refund_offset_amount,
    remainingAmount: row.original_amount - row.settled_amount - row.refund_offset_amount,
  }));
  const matchedStored = matchRows(
    storedSummary,
    (want, got) =>
      got.direction === want.direction &&
      got.originalAmount === want.originalAmount &&
      got.remainingAmount === want.remainingAmount &&
      (want.settledAmount === undefined || got.settledAmount === want.settledAmount) &&
      (want.refundOffsetAmount === undefined || got.refundOffsetAmount === want.refundOffsetAmount) &&
      (want.status === undefined || (got.remainingAmount === 0 ? "settled" : "open") === want.status),
  );
  assert.ok(
    matchedStored,
    `「${counterpartyLabel}」的 debts 權威狀態與表格不一致\n預期：${JSON.stringify(expected)}\n資料庫：${JSON.stringify(storedSummary)}`,
  );
  assert.deepEqual(
    new Set(boardItems.map((item) => item.debtId)),
    new Set(storedSummary.map((row) => row.debtId)),
    `GET /debts 回傳的「${counterpartyLabel}」往來與 debts 資料表不是同一組`,
  );
});

// T044 `"{使用者}" 的 {月份}預算使用如下：`
// 再讀確認：GET /budgets/{month} 的 total（`總支出預算`）或 categories 中同名分類列，與表格逐欄一致；
// `未設定` 對應 budgetAmount = null；各欄的 `—` 只代表該欄（usageRatio／progressPercent／overspentAmount）為 null。
// 預算 0 時另以 BudgetLine 公式核對：usageRatio = null、progressPercent = used > 0 ? 100 : 0、
// overspentAmount = max(used, 0)、remaining = −used。
// 權威狀態：已使用 = 該月（該分類）個人消費 − 退款（refunds.self_amount，依退款日期認列），退款另列；以 transactions、refunds 重算一致。
Then("{string} 的 {month}預算使用如下：", async function (this: LedgerWorld, userName: string, month: string, table: DataTable) {
  const user = await this.user(userName);
  const response = await apiRequest("GET", `/budgets/${month}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `讀取 ${month} 預算失敗（${response.status}）：${JSON.stringify(response.body)}`);
  type BudgetLine = {
    budgetAmount: number | null;
    used: number;
    refunds: number;
    usageRatio: number | null;
    progressPercent: number | null;
    overspentAmount: number | null;
    remaining: number | null;
    category?: { categoryId: string; name: string };
  };
  const status = response.body as { total: BudgetLine; categories: BudgetLine[] };
  const dump = JSON.stringify(response.body);

  const isDash = (text: string) => text === "—" || text === "-";
  const parsePercentCell = (text: string): number | null => {
    if (isDash(text)) return null;
    const match = /^(-?\d+(?:\.\d+)?)\s*%$/.exec(text);
    if (!match) throw new Error(`百分比格式不正確：${text}`);
    return Number(match[1]);
  };

  for (const row of table.hashes()) {
    const item = blankToUndefined(row["項目"]);
    if (!item) throw new Error("項目為必填");
    const budgetText = blankToUndefined(row["預算"]);
    if (!budgetText) throw new Error(`「${item}」的預算為必填（整數或「未設定」）`);
    const usedText = blankToUndefined(row["已使用"]);
    if (!usedText) throw new Error(`「${item}」的已使用為必填`);

    const isTotal = item === "總支出預算";
    const line = isTotal ? status.total : status.categories?.find((candidate) => candidate.category?.name === item);
    assert.ok(line, `GET /budgets/${month} 沒有「${item}」的預算列：${dump}`);

    // 再讀確認：表格列出的欄位逐一比對。
    const expected: Record<string, unknown> = {
      budgetAmount: budgetText === "未設定" ? null : parseAmount(budgetText),
      used: parseAmount(usedText),
    };
    const actual: Record<string, unknown> = { budgetAmount: line.budgetAmount, used: line.used };
    const ratioText = blankToUndefined(row["使用比例"]);
    if (ratioText !== undefined) {
      expected.usageRatio = parsePercentCell(ratioText);
      actual.usageRatio = line.usageRatio;
    }
    const barText = blankToUndefined(row["進度條"]);
    if (barText !== undefined) {
      expected.progressPercent = parsePercentCell(barText);
      actual.progressPercent = line.progressPercent;
    }
    const overspentText = blankToUndefined(row["超支"]);
    if (overspentText !== undefined) {
      expected.overspentAmount = isDash(overspentText) ? null : parseAmount(overspentText);
      actual.overspentAmount = line.overspentAmount;
    }
    const refundText = blankToUndefined(row["退款"]);
    if (refundText !== undefined) {
      expected.refunds = parseAmount(refundText);
      actual.refunds = line.refunds;
    }
    assert.deepEqual(actual, expected, `${month}「${item}」的預算使用與 GET /budgets/${month} 不符：${JSON.stringify(line)}`);
    if (expected.budgetAmount === 0) {
      const used = expected.used as number;
      assert.deepEqual(
        { usageRatio: line.usageRatio, progressPercent: line.progressPercent, overspentAmount: line.overspentAmount, remaining: line.remaining },
        { usageRatio: null, progressPercent: used > 0 ? 100 : 0, overspentAmount: Math.max(used, 0), remaining: -used },
        `${month}「${item}」預算 0 的使用狀態不符合 BudgetLine 公式：${JSON.stringify(line)}`,
      );
    }

    // 權威狀態：以 transactions（個人消費：一般支出、代墊付款自己分攤、他人代付）與 refunds（self_amount）重算該月使用；子類別併入所屬大類。
    const categoryId = line.category?.categoryId ?? null;
    if (!isTotal) assert.ok(categoryId, `GET /budgets/${month}「${item}」列缺少 category.categoryId：${JSON.stringify(line)}`);
    const [consumption] = await query<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS total FROM transactions
        WHERE ledger_id = $1 AND kind IN ('expense', 'split_payment', 'paid_by_other')
          AND to_char(transaction_date, 'YYYY-MM') = $2
          AND ($3::uuid IS NULL OR (category_id = $3::uuid OR category_id IN (SELECT category_id FROM categories WHERE ledger_id = $1 AND parent_category_id = $3::uuid)))`,
      [user.ledgerId, month, isTotal ? null : categoryId],
    );
    const [refunded] = await query<{ total: string }>(
      `SELECT COALESCE(SUM(r.self_amount), 0)::text AS total
         FROM refunds r JOIN transactions t ON t.transaction_id = r.transaction_id AND t.ledger_id = r.ledger_id
        WHERE r.ledger_id = $1 AND t.kind IN ('expense', 'split_payment', 'paid_by_other')
          AND to_char(r.refund_date, 'YYYY-MM') = $2
          AND ($3::uuid IS NULL OR (t.category_id = $3::uuid OR t.category_id IN (SELECT category_id FROM categories WHERE ledger_id = $1 AND parent_category_id = $3::uuid)))`,
      [user.ledgerId, month, isTotal ? null : categoryId],
    );
    const recomputedRefunds = Number(refunded.total);
    const recomputedUsed = Number(consumption.total) - recomputedRefunds;
    assert.equal(recomputedUsed, expected.used, `${month}「${item}」以 transactions、refunds 重算的已使用為 ${recomputedUsed}`);
    if (refundText !== undefined) {
      assert.equal(recomputedRefunds, expected.refunds, `${month}「${item}」以 refunds 重算的退款為 ${recomputedRefunds}`);
    }
  }
});

// T046 `帳單 "{付款來源}" 中 "{摘要}" 這一列為 "{狀態}"`
// 帳單列取 world.importRows[摘要]，且該列須屬於付款來源「付款來源」的批次。
// 必查：再讀確認 GET /statement-imports/{batchId} 該列處理狀態一致；
// 權威狀態 statement_import_rows 該列 status 一致；「待處理」時 transaction_id、refund_id 皆為 null。
const STATEMENT_ROW_STATUS_BY_LABEL: Record<string, string> = {
  待處理: "pending",
  疑似相符: "suspected_match",
  已連結: "linked",
  已補記: "backfilled",
  已忽略: "ignored",
  退款待處理: "refund_pending",
  已轉退款: "refund_resolved",
  無法處理: "unprocessable",
};

Then(
  "帳單 {string} 中 {string} 這一列為 {string}",
  async function (this: LedgerWorld, sourceName: string, description: string, statusLabel: string) {
    const expectedStatus = STATEMENT_ROW_STATUS_BY_LABEL[statusLabel];
    assert.ok(expectedStatus, `未知的帳單列狀態「${statusLabel}」`);
    const user = await this.user();
    const rowRef = this.importRows[description];
    assert.ok(rowRef, `world.importRows 沒有帳單列「${description}」，請先以 Given／When 匯入該帳單`);

    const [stored] = await query<{
      batch_id: string;
      status: string;
      transaction_id: string | null;
      refund_id: string | null;
      source_name: string;
    }>(
      `SELECT r.batch_id::text AS batch_id, r.status::text AS status,
              r.transaction_id::text AS transaction_id, r.refund_id::text AS refund_id, p.name AS source_name
         FROM statement_import_rows r
         JOIN payment_sources p ON p.payment_source_id = r.payment_source_id AND p.ledger_id = r.ledger_id
        WHERE r.row_id = $1 AND r.ledger_id = $2`,
      [rowRef.id, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到帳單列「${description}」`);
    assert.equal(stored.source_name, sourceName, `帳單列「${description}」不屬於「${sourceName}」的帳單`);
    if (typeof rowRef.batchId === "string") {
      assert.equal(stored.batch_id, rowRef.batchId, `帳單列「${description}」的批次與 world 記錄不符`);
    }

    const response = await apiRequest("GET", `/statement-imports/${stored.batch_id}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `取得「${sourceName}」帳單批次失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const apiRow = (response.body.rows as Array<{ rowId: string; status: string }>).find((row) => row.rowId === rowRef.id);
    assert.ok(apiRow, `GET /statement-imports/${stored.batch_id} 找不到帳單列「${description}」`);
    assert.equal(apiRow.status, expectedStatus, `「${sourceName}」帳單中「${description}」的處理狀態應為「${statusLabel}」`);

    assert.equal(stored.status, expectedStatus, `statement_import_rows 中「${description}」的 status 應為 ${expectedStatus}`);
    if (expectedStatus === "pending") {
      assert.deepEqual(
        { transactionId: stored.transaction_id, refundId: stored.refund_id },
        { transactionId: null, refundId: null },
        `待處理的帳單列「${description}」不應連到交易或退款`,
      );
    }
  },
);

// T038 `"{項目}" 的明細如下：`
// 必查：呈現結果（前一個 When 若回傳該交易，回應欄位一致）、再讀確認（GET /transactions/{id} 與表格一致；`代墊 {對象}` 比對該對象分攤額）、
// 權威狀態（transactions 及其關聯：分類、付款來源、代墊往來、退款、連到的期、對帳列，對應欄位一致）。
// 值的寫法：種類（一般收入／一般支出／代墊付款／他人代付）、來源標記（網頁／LINE／CSV／固定項目／分期／資料匯入／捷徑）、商家（沒有時寫 `無`）、
// 對帳狀態（未對帳／已對帳）、連到的期（`{計畫名稱} 2026 年 11 月` 或 `無`）；沒有值的欄位寫 `無`。
type TransactionDetailValue = string | number | null;

const DETAIL_KIND_LABELS: Record<string, string> = {
  income: "一般收入",
  expense: "一般支出",
  split_payment: "代墊付款",
  paid_by_other: "他人代付",
};
const DETAIL_CHANNEL_LABELS: Record<string, string> = {
  web: "網頁",
  line: "LINE",
  csv: "CSV",
  fixed_plan: "固定項目",
  installment_plan: "分期",
  data_import: "資料匯入",
  shortcut: "捷徑",
};
const DETAIL_PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "現金",
  credit_card: "信用卡",
  line_pay: "LINE Pay",
  bank_transfer: "銀行轉帳",
  other: "其他",
};
const DETAIL_RECONCILIATION_LABELS: Record<string, string> = { unreconciled: "未對帳", reconciled: "已對帳" };
const DETAIL_AMOUNT_FIELDS = new Set(["金額", "付款合計", "自己分攤", "累計已退款", "可退款金額", "版本"]);

/** `小明` → { name: 小明 }；`小明（第 2 位）` → { name: 小明, index: 2 }。 */
function parseDetailCounterparty(text: string): { name: string; index?: number } {
  const match = /^(.*?)\s*[（(]第\s*(\d+)\s*位[）)]$/.exec(text.trim());
  return match ? { name: match[1].trim(), index: Number(match[2]) } : { name: text.trim() };
}

/** 把表格的「值」正規化成可比對的形式；`無` 或空白為 null。 */
function normalizeDetailExpected(field: string, raw: string): TransactionDetailValue {
  const text = raw.trim();
  if (text === "" || text === "無") return null;
  if (DETAIL_AMOUNT_FIELDS.has(field) || field.startsWith("代墊 ")) return parseAmount(text);
  if (field === "連到的期") {
    const match = /^(.*\S)\s+(\d{4})\s*年\s*(\d{1,2})\s*月$/.exec(text);
    if (!match) throw new Error(`連到的期格式應為「{計畫名稱} 2026 年 11 月」：${raw}`);
    return `${match[1]}|${match[2]}-${match[3].padStart(2, "0")}`;
  }
  return text;
}

/** 從 Transaction（GET /transactions/{id} 或 When 回應）取出表格欄位；回應沒有該欄位時回傳 undefined（不比對）。 */
interface ApiTransactionDetail {
  [key: string]: unknown;
  kind?: string;
  title?: string;
  amount?: number;
  transactionDate?: string;
  category?: { name?: string | null } | null;
  paymentMethod?: string | null;
  paymentSource?: { name?: string | null } | null;
  note?: string | null;
  paymentTotal?: number | null;
  refundedTotal?: number;
  refundableAmount?: number;
  channel?: string;
  reconciliationStatus?: string;
  linkedPeriod?: { planName: string; periodMonth: string } | null;
  version?: number;
  shares?: Array<{ counterparty?: { name?: string; sameNameIndex?: number } | null; amount: number }>;
}

function transactionDetailFromApi(tx: ApiTransactionDetail, field: string): TransactionDetailValue | undefined {
  const has = (key: string) => tx != null && Object.prototype.hasOwnProperty.call(tx, key);
  if (field.startsWith("代墊 ")) {
    if (!has("shares")) return undefined;
    const target = parseDetailCounterparty(field.slice("代墊 ".length));
    const matches = (tx.shares as NonNullable<ApiTransactionDetail["shares"]>).filter(
      (share) =>
        share.counterparty?.name === target.name && (target.index === undefined || share.counterparty?.sameNameIndex === target.index),
    );
    assert.ok(matches.length <= 1, `「${field}」對到多個分攤，請以「（第 N 位）」指明`);
    return matches[0]?.amount ?? null;
  }
  switch (field) {
    case "種類":
      return has("kind") ? (DETAIL_KIND_LABELS[tx.kind!] ?? tx.kind!) : undefined;
    case "項目":
      return has("title") ? tx.title : undefined;
    case "商家":
      return has("merchant") ? ((tx.merchant as string | null) ?? null) : undefined;
    case "金額":
      return has("amount") ? tx.amount : undefined;
    case "記帳日期":
      return has("transactionDate") ? tx.transactionDate : undefined;
    case "分類":
      return has("category") ? (tx.category?.name ?? null) : undefined;
    case "付款管道":
      return has("paymentMethod")
        ? tx.paymentMethod
          ? (DETAIL_PAYMENT_METHOD_LABELS[tx.paymentMethod] ?? tx.paymentMethod)
          : null
        : undefined;
    case "付款來源":
      return has("paymentSource") ? (tx.paymentSource?.name ?? null) : undefined;
    case "備註":
      return has("note") ? tx.note || null : undefined;
    case "付款合計":
      return has("paymentTotal") ? (tx.paymentTotal ?? null) : undefined;
    case "自己分攤":
      return has("kind") && has("amount") ? (tx.kind === "split_payment" ? tx.amount : null) : undefined;
    case "累計已退款":
      return has("refundedTotal") ? tx.refundedTotal : undefined;
    case "可退款金額":
      return has("refundableAmount") ? tx.refundableAmount : undefined;
    case "來源標記":
      return has("channel") ? (DETAIL_CHANNEL_LABELS[tx.channel!] ?? tx.channel!) : undefined;
    case "對帳狀態":
      return has("reconciliationStatus")
        ? (DETAIL_RECONCILIATION_LABELS[tx.reconciliationStatus!] ?? tx.reconciliationStatus!)
        : undefined;
    case "連到的期":
      return has("linkedPeriod")
        ? tx.linkedPeriod
          ? `${tx.linkedPeriod.planName}|${tx.linkedPeriod.periodMonth}`
          : null
        : undefined;
    case "版本":
      return has("version") ? tx.version : undefined;
    default:
      throw new Error(`「的明細如下」不支援欄位「${field}」`);
  }
}

interface TransactionDetailRow {
  kind: string;
  title: string;
  transaction_date: string;
  category: string | null;
  payment_method: string | null;
  payment_source: string | null;
  note: string | null;
  amount: number;
  payment_total: number | null;
  channel: string;
  version: number;
  refunded_total: number;
  reconciled: boolean;
  linked_period: string | null;
  merchant: string | null;
}

/** 從測試資料庫的 transactions 及其關聯取出表格欄位。 */
function transactionDetailFromDb(
  row: TransactionDetailRow,
  shares: { name: string; same_name_index: number; amount: number }[],
  field: string,
): TransactionDetailValue {
  if (field.startsWith("代墊 ")) {
    const target = parseDetailCounterparty(field.slice("代墊 ".length));
    const matches = shares.filter(
      (share) => share.name === target.name && (target.index === undefined || share.same_name_index === target.index),
    );
    assert.ok(matches.length <= 1, `「${field}」對到多個代墊往來，請以「（第 N 位）」指明`);
    return matches[0]?.amount ?? null;
  }
  switch (field) {
    case "種類":
      return DETAIL_KIND_LABELS[row.kind] ?? row.kind;
    case "項目":
      return row.title;
    case "商家":
      return row.merchant;
    case "金額":
      return row.amount;
    case "記帳日期":
      return row.transaction_date;
    case "分類":
      return row.category;
    case "付款管道":
      return row.payment_method ? (DETAIL_PAYMENT_METHOD_LABELS[row.payment_method] ?? row.payment_method) : null;
    case "付款來源":
      return row.payment_source;
    case "備註":
      return row.note || null;
    case "付款合計":
      return row.payment_total;
    case "自己分攤":
      return row.kind === "split_payment" ? row.amount : null;
    case "累計已退款":
      return row.refunded_total;
    case "可退款金額":
      return row.kind === "expense" ? row.amount : row.kind === "split_payment" ? row.payment_total : 0;
    case "來源標記":
      return DETAIL_CHANNEL_LABELS[row.channel] ?? row.channel;
    case "對帳狀態":
      return row.reconciled ? "已對帳" : "未對帳";
    case "連到的期":
      return row.linked_period;
    case "版本":
      return row.version;
    default:
      throw new Error(`「的明細如下」不支援欄位「${field}」`);
  }
}

Then("{string} 的明細如下：", async function (this: LedgerWorld, title: string, table: DataTable) {
  const user = await this.user();
  const expected: [string, TransactionDetailValue][] = table.hashes().map((row) => {
    const field = blankToUndefined(row["欄位"]);
    if (!field) throw new Error("欄位為必填");
    return [field, normalizeDetailExpected(field, row["值"] ?? "")];
  });

  // 以 world.transactions[項目] 找交易；When 建立的交易若未回寫 world，改以帳上唯一同名的收支為準。
  let transactionId = this.transactions[title]?.id;
  if (!transactionId) {
    const found = await query<{ transaction_id: string }>(
      `SELECT transaction_id FROM transactions WHERE ledger_id = $1 AND title = $2`,
      [user.ledgerId, title],
    );
    assert.equal(found.length, 1, `帳上名為「${title}」的收支應恰有一筆才能查明細，實際 ${found.length} 筆`);
    transactionId = found[0].transaction_id;
  }

  // 呈現結果：前一個 When 若回傳該交易，回應欄位一致（回應本身或其 transaction 欄位）。
  const body = this.lastResponse?.body;
  const returned = [body, body?.transaction].find(
    (candidate) => candidate && typeof candidate === "object" && candidate.transactionId === transactionId,
  );
  if (returned) {
    for (const [field, value] of expected) {
      const actual = transactionDetailFromApi(returned, field);
      if (actual === undefined) continue;
      assert.deepEqual(actual, value, `前一個操作回傳的「${title}」${field} 不符：${JSON.stringify(returned)}`);
    }
  }

  // 再讀確認：GET /transactions/{id}。
  const detail = await apiRequest("GET", `/transactions/${transactionId}`, { cookie: user.cookie });
  assert.equal(detail.status, 200, `讀取「${title}」明細失敗（${detail.status}）：${JSON.stringify(detail.body)}`);
  for (const [field, value] of expected) {
    const actual = transactionDetailFromApi(detail.body, field);
    assert.notEqual(actual, undefined, `GET /transactions/${transactionId} 缺少「${field}」對應的欄位：${JSON.stringify(detail.body)}`);
    assert.deepEqual(actual, value, `GET /transactions/{id} 的「${title}」${field} 不符：${JSON.stringify(detail.body)}`);
  }

  // 權威狀態：transactions 與其關聯表。
  const [stored] = await query<TransactionDetailRow>(
    `SELECT t.kind::text AS kind, t.title, t.merchant, to_char(t.transaction_date, 'YYYY-MM-DD') AS transaction_date,
            c.name AS category, t.payment_method::text AS payment_method, ps.name AS payment_source, t.note,
            t.amount, t.payment_total, t.created_via::text AS channel, t.version,
            (SELECT COALESCE(SUM(r.amount), 0)::int FROM refunds r
              WHERE r.ledger_id = t.ledger_id AND r.transaction_id = t.transaction_id) AS refunded_total,
            EXISTS (SELECT 1 FROM statement_import_rows s
                     WHERE s.ledger_id = t.ledger_id AND s.transaction_id = t.transaction_id
                       AND s.status IN ('linked', 'backfilled')) AS reconciled,
            (SELECT p.name || '|' || to_char(pp.period_month, 'YYYY-MM') FROM plan_periods pp
               JOIN plans p ON p.plan_id = pp.plan_id
              WHERE pp.ledger_id = t.ledger_id AND pp.transaction_id = t.transaction_id) AS linked_period
       FROM transactions t
       LEFT JOIN categories c ON c.category_id = t.category_id
       LEFT JOIN payment_sources ps ON ps.payment_source_id = t.payment_source_id
      WHERE t.transaction_id = $1 AND t.ledger_id = $2`,
    [transactionId, user.ledgerId],
  );
  assert.ok(stored, `transactions 找不到「${title}」（${transactionId}）`);
  const shares = expected.some(([field]) => field.startsWith("代墊 "))
    ? await query<{ name: string; same_name_index: number; amount: number }>(
        `SELECT c.name, c.same_name_index::int AS same_name_index, d.original_amount AS amount
           FROM debts d
           JOIN (SELECT counterparty_id, name,
                        row_number() OVER (PARTITION BY name ORDER BY created_at, counterparty_id) AS same_name_index
                   FROM counterparties WHERE ledger_id = $1) c ON c.counterparty_id = d.counterparty_id
          WHERE d.ledger_id = $1 AND d.source_transaction_id = $2 AND d.direction = 'advanced'`,
        [user.ledgerId, transactionId],
      )
    : [];
  for (const [field, value] of expected) {
    assert.deepEqual(transactionDetailFromDb(stored, shares, field), value, `「${title}」${field} 的權威狀態不符`);
  }
});
