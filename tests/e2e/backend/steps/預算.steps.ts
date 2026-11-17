// 權威 DSL：specs/truth/features/backend/預算/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { parseAmount } from "../../shared/parse";
import { ensureCategory } from "../../shared/reference-data";

// T147 `"{使用者}" 的 {月份}預算已由上月複製`
// 呼叫 POST /budgets/{month}/copy-previous，確認目標月份月預算與未封存分類預算等於上月，並回寫 world.budgets[month]。
Given("{string} 的 {month}預算已由上月複製", async function (this: LedgerWorld, userName: string, monthText: string) {
  const user = await this.user(userName);
  const month = monthText;
  const [yearText, monthNumberText] = month.split("-");
  const previousDate = new Date(Date.UTC(Number(yearText), Number(monthNumberText) - 2, 1));
  const previousMonth = previousDate.toISOString().slice(0, 7);

  const [source] = await query<{
    budget_id: string;
    total_budget: number | null;
    expected_income: number | null;
  }>(
    `SELECT budget_id, total_budget, expected_income
       FROM monthly_budgets
      WHERE ledger_id = $1 AND month = $2::date`,
    [user.ledgerId, `${previousMonth}-01`],
  );
  assert.ok(source, `${previousMonth} 必須先有預算才能複製到 ${month}`);
  const sourceCategories = await query<{ name: string; amount: number }>(
    `SELECT c.name, cb.amount
       FROM category_budgets cb
       JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
      WHERE cb.ledger_id = $1 AND cb.budget_id = $2 AND c.archived_at IS NULL
      ORDER BY c.name`,
    [user.ledgerId, source.budget_id],
  );

  const response = await apiRequest("POST", `/budgets/${month}/copy-previous`, { cookie: user.cookie });
  assert.equal(response.status, 201, `複製 ${previousMonth} 預算到 ${month} 失敗（${response.status}）：${JSON.stringify(response.body)}`);

  const [copied] = await query<{
    budget_id: string;
    total_budget: number | null;
    expected_income: number | null;
    version: number;
  }>(
    `SELECT budget_id, total_budget, expected_income, version
       FROM monthly_budgets
      WHERE ledger_id = $1 AND month = $2::date`,
    [user.ledgerId, `${month}-01`],
  );
  assert.ok(copied, `monthly_budgets 沒有複製後的 ${month} 預算列`);
  assert.deepEqual(
    { totalBudget: copied.total_budget, expectedIncome: copied.expected_income },
    { totalBudget: source.total_budget, expectedIncome: source.expected_income },
    `${month} 月預算欄位應與 ${previousMonth} 相同`,
  );

  const copiedCategories = await query<{ name: string; amount: number }>(
    `SELECT c.name, cb.amount
       FROM category_budgets cb
       JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
      WHERE cb.ledger_id = $1 AND cb.budget_id = $2
      ORDER BY c.name`,
    [user.ledgerId, copied.budget_id],
  );
  assert.deepEqual(copiedCategories, sourceCategories, `${month} 分類預算應與 ${previousMonth} 相同`);

  this.lastResponse = response;
  this.budgets[month] = { id: copied.budget_id, version: copied.version };
});

// T148 `"{使用者}" 儲存 {月份}預算如下：`
// 整月取代表格設定；未列欄位送 null/空陣列，版本取該月目前版本（未設定為 0）。
When(
  "{string} 儲存 {month}預算如下：",
  async function (this: LedgerWorld, userName: string, monthText: string, table: DataTable) {
    const user = await this.user(userName);
    const month = monthText;
    const rows = table.hashes();
    let totalBudget: number | null = null;
    let expectedIncome: number | null = null;
    const categoryBudgets: Array<{ categoryId: string; amount: number }> = [];
    const expectedCategories: Array<{ name: string; amount: number }> = [];

    for (const row of rows) {
      const item = row["項目"]?.trim();
      const amountText = row["金額"];
      assert.ok(item, "預算 DataTable 的「項目」不可空白");
      assert.ok(amountText !== undefined && amountText !== "", `預算項目「${item}」缺少金額`);
      const amount = parseAmount(amountText);
      if (item === "總支出預算") {
        totalBudget = amount;
      } else if (item === "預計收入") {
        expectedIncome = amount;
      } else {
        const [existing] = await query<{ category_id: string }>(
          `SELECT category_id FROM categories
            WHERE ledger_id = $1 AND name = $2
            ORDER BY (kind = 'expense') DESC, created_at LIMIT 1`,
          [user.ledgerId, item],
        );
        const categoryId = existing?.category_id ?? (await ensureCategory(user.ledgerId, item, "expense"));
        categoryBudgets.push({ categoryId, amount });
        expectedCategories.push({ name: item, amount });
      }
    }

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const [existingBudget] = await query<{ budget_id: string; version: number }>(
      `SELECT budget_id, version FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${month}-01`],
    );
    const beforeRows = await query<{ budget_id: string; total_budget: number | null; expected_income: number | null }>(
      `SELECT budget_id, total_budget, expected_income FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${month}-01`],
    );
    const beforeCategories = existingBudget
      ? await query<{ category_id: string; amount: number }>(
          `SELECT category_id, amount FROM category_budgets WHERE ledger_id = $1 AND budget_id = $2 ORDER BY category_id`,
          [user.ledgerId, existingBudget.budget_id],
        )
      : [];
    const otherMonthsBefore = before.monthly_budgets.filter((row) => String(row.month).slice(0, 7) !== month);
    const otherCategoryBudgetsBefore = await query<{ month: string; category_id: string; amount: number }>(
      `SELECT to_char(mb.month, 'YYYY-MM') AS month, cb.category_id, cb.amount
         FROM category_budgets cb
         JOIN monthly_budgets mb ON mb.ledger_id = cb.ledger_id AND mb.budget_id = cb.budget_id
        WHERE cb.ledger_id = $1 AND mb.month <> $2::date
        ORDER BY mb.month, cb.category_id`,
      [user.ledgerId, `${month}-01`],
    );

    this.lastResponse = await apiRequest("PUT", `/budgets/${month}`, {
      cookie: user.cookie,
      ifMatch: existingBudget?.version ?? 0,
      body: { totalBudget, categoryBudgets, expectedIncome },
    });

    const afterRows = await query<{ budget_id: string; total_budget: number | null; expected_income: number | null }>(
      `SELECT budget_id, total_budget, expected_income FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${month}-01`],
    );
    const afterBudget = afterRows[0];
    const afterCategories = afterBudget
      ? await query<{ category_id: string; amount: number }>(
          `SELECT category_id, amount FROM category_budgets WHERE ledger_id = $1 AND budget_id = $2 ORDER BY category_id`,
          [user.ledgerId, afterBudget.budget_id],
        )
      : [];
    const after = await takeSnapshot(user.ledgerId);
    const otherMonthsAfter = after.monthly_budgets.filter((row) => String(row.month).slice(0, 7) !== month);
    const otherCategoryBudgetsAfter = await query<{ month: string; category_id: string; amount: number }>(
      `SELECT to_char(mb.month, 'YYYY-MM') AS month, cb.category_id, cb.amount
         FROM category_budgets cb
         JOIN monthly_budgets mb ON mb.ledger_id = cb.ledger_id AND mb.budget_id = cb.budget_id
        WHERE cb.ledger_id = $1 AND mb.month <> $2::date
        ORDER BY mb.month, cb.category_id`,
      [user.ledgerId, `${month}-01`],
    );
    assert.deepEqual(otherMonthsAfter, otherMonthsBefore, `儲存 ${month} 預算不應改動其他月份的 monthly_budgets`);
    assert.deepEqual(
      otherCategoryBudgetsAfter,
      otherCategoryBudgetsBefore,
      `儲存 ${month} 預算不應改動其他月份的 category_budgets`,
    );

    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.equal(this.lastResponse.status, 200, `儲存月預算應回 200：${JSON.stringify(this.lastResponse.body)}`);
      assert.ok(afterBudget, `${month} 的 monthly_budgets 應存在`);
      assert.deepEqual(
        { totalBudget: afterBudget.total_budget, expectedIncome: afterBudget.expected_income },
        { totalBudget, expectedIncome },
        `${month} 的總支出預算與預計收入應整月取代為本次表格設定`,
      );
      const actualCategories = await query<{ name: string; amount: number }>(
        `SELECT c.name, cb.amount FROM category_budgets cb
           JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
          WHERE cb.ledger_id = $1 AND cb.budget_id = $2 ORDER BY c.name`,
        [user.ledgerId, afterBudget.budget_id],
      );
      assert.deepEqual(actualCategories, expectedCategories.sort((a, b) => a.name.localeCompare(b.name)), `${month} 分類預算應恰為本次表格`);
      this.budgets[month] = { id: afterBudget.budget_id, version: Number(this.lastResponse.body.version) };
    } else {
      assert.deepEqual(afterRows, beforeRows, `儲存 ${month} 預算遭拒後 monthly_budgets 應不變`);
      assert.deepEqual(afterCategories, beforeCategories, `儲存 ${month} 預算遭拒後 category_budgets 應不變`);
    }
  },
);

// T158 `預算回傳該月尚未設定，且上月可以複製`
// 核對未設定預算回應與資料庫中目標月份沒有 monthly_budgets 列。
Then("預算回傳該月尚未設定，且上月可以複製", async function (this: LedgerWorld) {
  const response = this.lastResponse;
  assert.ok(response, "尚無預算查詢回應");
  assert.equal(response.status, 200, `預算查詢失敗（${response.status}）：${JSON.stringify(response.body)}`);
  assert.equal(response.body.configured, false, "該月預算應標示尚未設定");
  assert.equal(response.body.previousMonthCopyable, true, "上月預算應可複製");

  const month = response.body.month;
  assert.match(month, /^\d{4}-\d{2}$/, `預算回應月份格式不正確：${month}`);
  const user = await this.user();
  const [budget] = await query<{ budget_id: string }>(
    `SELECT budget_id FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
    [user.ledgerId, `${month}-01`],
  );
  assert.equal(budget, undefined, `${month} 尚未設定時 monthly_budgets 不應有資料列`);
});

// T150 `"{使用者}" 查看 {月份}預算`
// 呼叫 GET /budgets/{month} 並回寫 world.lastResponse。
When("{string} 查看 {month}預算", async function (this: LedgerWorld, userName: string, monthText: string) {
  const user = await this.user(userName);
  const month = monthText;
  this.lastResponse = await apiRequest("GET", `/budgets/${month}`, { cookie: user.cookie });
});

// T149 `"{使用者}" 把上月預算複製到 {月份}`
// 呼叫 POST /budgets/{month}/copy-previous；成功時核對目標月與上月一致，遭拒時核對目標月不變。
When(
  "{string} 把上月預算複製到 {month}",
  async function (this: LedgerWorld, userName: string, monthText: string) {
    const user = await this.user(userName);
    const month = monthText;
    const previousDate = new Date(`${month}-01T00:00:00.000Z`);
    previousDate.setUTCMonth(previousDate.getUTCMonth() - 1);
    const previousMonth = `${previousDate.getUTCFullYear()}-${String(previousDate.getUTCMonth() + 1).padStart(2, "0")}`;

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const [sourceBefore] = await query<{
      budget_id: string;
      total_budget: number | null;
      expected_income: number | null;
    }>(
      `SELECT budget_id, total_budget, expected_income
         FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${previousMonth}-01`],
    );
    const sourceCategories = sourceBefore
      ? await query<{ name: string; amount: number }>(
          `SELECT c.name, cb.amount
             FROM category_budgets cb
             JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
            WHERE cb.ledger_id = $1 AND cb.budget_id = $2 AND c.archived_at IS NULL
            ORDER BY c.name`,
          [user.ledgerId, sourceBefore.budget_id],
        )
      : [];
    const [targetBefore] = await query<{
      budget_id: string;
      total_budget: number | null;
      expected_income: number | null;
    }>(
      `SELECT budget_id, total_budget, expected_income
         FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${month}-01`],
    );
    const targetCategoriesBefore = targetBefore
      ? await query<{ name: string; amount: number }>(
          `SELECT c.name, cb.amount
             FROM category_budgets cb
             JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
            WHERE cb.ledger_id = $1 AND cb.budget_id = $2
            ORDER BY c.name`,
          [user.ledgerId, targetBefore.budget_id],
        )
      : [];

    const response = await apiRequest("POST", `/budgets/${month}/copy-previous`, { cookie: user.cookie });
    this.lastResponse = response;
    assert.ok(
      response.status === 201 || response.status === 409,
      `複製 ${previousMonth} 預算到 ${month} 應成功或以衝突拒絕（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const [targetAfter] = await query<{
      budget_id: string;
      total_budget: number | null;
      expected_income: number | null;
    }>(
      `SELECT budget_id, total_budget, expected_income
         FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${month}-01`],
    );
    const targetCategoriesAfter = targetAfter
      ? await query<{ name: string; amount: number }>(
          `SELECT c.name, cb.amount
             FROM category_budgets cb
             JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
            WHERE cb.ledger_id = $1 AND cb.budget_id = $2
            ORDER BY c.name`,
          [user.ledgerId, targetAfter.budget_id],
        )
      : [];

    if (response.status === 201) {
      assert.ok(sourceBefore, `複製成功但 ${previousMonth} 來源預算不存在`);
      assert.ok(targetAfter, `複製成功但 ${month} 目標預算不存在`);
      assert.deepEqual(
        { total_budget: targetAfter.total_budget, expected_income: targetAfter.expected_income },
        { total_budget: sourceBefore.total_budget, expected_income: sourceBefore.expected_income },
        `${month} 月層預算應複製自 ${previousMonth}`,
      );
      assert.deepEqual(targetCategoriesAfter, sourceCategories, `${month} 分類預算應複製自 ${previousMonth}`);
      this.budgets[month] = { id: targetAfter.budget_id, version: response.body.version };
    } else {
      assert.deepEqual(targetAfter ?? null, targetBefore ?? null, `${month} 預算遭拒時 monthly_budgets 不應改變`);
      assert.deepEqual(targetCategoriesAfter, targetCategoriesBefore, `${month} 預算遭拒時 category_budgets 不應改變`);
    }
  },
);

// T151 `"{使用者}" 以月份 "{月份字串}" 查看預算`
// 原樣使用輸入月份查詢，包含格式錯誤的月份；回寫 world.lastResponse。
When("{string} 以月份 {string} 查看預算", async function (this: LedgerWorld, userName: string, monthText: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", `/budgets/${monthText}`, { cookie: user.cookie });
});

// T152 `"{使用者}" 的 {月份}預算設定如下：`
// 再讀 GET /budgets/{month}，逐項核對回應與 monthly_budgets/category_budgets；未列分類視為未設定。
Then(
  "{string} 的 {month}預算設定如下：",
  async function (this: LedgerWorld, userName: string, monthText: string, table: DataTable) {
    const user = await this.user(userName);
    const month = monthText;
    const rows = table.hashes();
    const expected = new Map<string, number | null>();
    for (const row of rows) {
      const item = row["項目"]?.trim();
      const amountText = row["金額"]?.trim();
      assert.ok(item, "預算設定表的項目不可空白");
      assert.ok(amountText, `預算設定表「${item}」的金額不可空白`);
      assert.equal(expected.has(item), false, `預算設定表「${item}」不可重複`);
      expected.set(item, amountText === "未設定" ? null : parseAmount(amountText));
    }

    const response = await apiRequest("GET", `/budgets/${month}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `讀取 ${month} 預算失敗（${response.status}）：${JSON.stringify(response.body)}`);
    this.lastResponse = response;
    const body = response.body;
    const expectedTotal = expected.get("總支出預算") ?? null;
    const expectedIncome = expected.get("預計收入") ?? null;
    assert.equal(body.month, month, `預算回應月份應為 ${month}`);
    assert.equal(body.total?.budgetAmount ?? null, expectedTotal, `${month} 總支出預算不符`);
    assert.equal(body.expectedIncome ?? null, expectedIncome, `${month} 預計收入不符`);

    const expectedCategories = [...expected.entries()]
      .filter(([name, amount]) => name !== "總支出預算" && name !== "預計收入" && amount !== null)
      .map(([name, amount]) => ({ name, amount }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const responseCategories = (body.categories ?? []) as Array<{
      category?: { name?: string };
      budgetAmount?: number | null;
    }>;
    const responseBudgets = responseCategories
      .filter((row) => row.budgetAmount !== null && row.budgetAmount !== undefined)
      .map((row) => ({ name: row.category?.name ?? "", amount: row.budgetAmount as number }))
      .sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(responseBudgets, expectedCategories, `${month} API 分類預算應與表格完全一致，未列分類皆未設定`);
    for (const [name, amount] of expected.entries()) {
      if (name === "總支出預算" || name === "預計收入") continue;
      const row = responseCategories.find((item) => item.category?.name === name);
      assert.equal(row?.budgetAmount ?? null, amount, `${month} 分類「${name}」預算不符`);
    }

    const [budget] = await query<{ budget_id: string; total_budget: number | null; expected_income: number | null }>(
      `SELECT budget_id, total_budget, expected_income
         FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${month}-01`],
    );
    assert.deepEqual(
      { totalBudget: budget?.total_budget ?? null, expectedIncome: budget?.expected_income ?? null },
      { totalBudget: expectedTotal, expectedIncome: expectedIncome },
      `${month} monthly_budgets 權威狀態不符`,
    );
    const databaseCategories = budget
      ? await query<{ name: string; amount: number }>(
          `SELECT c.name, cb.amount
             FROM category_budgets cb
             JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
            WHERE cb.ledger_id = $1 AND cb.budget_id = $2 ORDER BY c.name`,
          [user.ledgerId, budget.budget_id],
        )
      : [];
    assert.deepEqual(databaseCategories, expectedCategories, `${month} category_budgets 權威狀態應與表格完全一致`);
  },
);

// T153 `這次儲存附帶提醒 "{提醒}"`
// 驗證儲存回應中的超支提醒與提醒文字一致，並確認資料庫已保存預算。
Then("這次儲存附帶提醒 {string}", async function (this: LedgerWorld, reminder: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚無月預算儲存回應");
  assert.ok(response.status >= 200 && response.status < 300, `月預算儲存應成功（${response.status}）：${JSON.stringify(response.body)}`);

  const match = /分類預算合計\s+([\d,]+)\s+大於總支出預算\s+([\d,]+)/.exec(reminder);
  assert.ok(match, `提醒格式不正確：「${reminder}」`);
  const expectedCategorySum = parseAmount(match[1]);
  const expectedTotalBudget = parseAmount(match[2]);
  assert.equal(response.body.categorySumExceedsTotal, true, "回應應標示分類預算合計超過總支出預算");
  assert.equal(response.body.categoryBudgetSum, expectedCategorySum, "回應的分類預算合計與提醒不符");
  assert.equal(response.body.total?.budgetAmount, expectedTotalBudget, "回應的總支出預算與提醒不符");

  const user = await this.user();
  const month = response.body.month;
  assert.match(month, /^\d{4}-\d{2}$/, `預算回應月份格式不正確：${month}`);
  const [budget] = await query<{ budget_id: string; total_budget: number | null }>(
    `SELECT budget_id, total_budget FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
    [user.ledgerId, `${month}-01`],
  );
  assert.ok(budget, `提醒回應對應月份 ${month} 的預算未保存`);
  const [categoryTotal] = await query<{ total: number }>(
    `SELECT COALESCE(SUM(amount), 0)::int AS total FROM category_budgets WHERE ledger_id = $1 AND budget_id = $2`,
    [user.ledgerId, budget.budget_id],
  );
  assert.equal(budget.total_budget, expectedTotalBudget, "資料庫總支出預算與提醒不符");
  assert.equal(categoryTotal.total, expectedCategorySum, "資料庫分類預算合計與提醒不符");
});

// T154 `預算回傳提醒 "{提醒}"`
// 核對預算查詢回應中的超支提醒欄位與提醒文字所含金額一致。
Then("預算回傳提醒 {string}", async function (this: LedgerWorld, reminder: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚無預算查詢回應");

  const match = /分類預算合計\s+([\d,]+)\s+大於總支出預算\s+([\d,]+)/.exec(reminder);
  assert.ok(match, `提醒格式不正確：「${reminder}」`);
  const expectedCategorySum = parseAmount(match[1]);
  const expectedTotalBudget = parseAmount(match[2]);

  assert.equal(response.body.categorySumExceedsTotal, true, "預算回應應標示分類預算合計超過總支出預算");
  assert.equal(response.body.categoryBudgetSum, expectedCategorySum, "回應的分類預算合計與提醒不符");
  assert.equal(response.body.total?.budgetAmount, expectedTotalBudget, "回應的總支出預算與提醒不符");
});

// T155 `預算回傳預計收入 {預計收入}、實際收入 {實際收入}`
// 核對查詢回應的預計／實際收入，並分別確認 monthly_budgets 與該月收入交易合計。
Then(
  "預算回傳預計收入 {amount}、實際收入 {amount}",
  async function (this: LedgerWorld, expectedIncome: number, actualIncome: number) {
    const response = this.lastResponse;
    assert.ok(response, "尚無預算查詢回應");
    assert.equal(response.status, 200, `預算查詢失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const month = response.body.month;
    assert.match(month, /^\d{4}-\d{2}$/, `預算回應月份格式不正確：${month}`);
    assert.equal(response.body.expectedIncome, expectedIncome, "回應的預計收入不符");
    assert.equal(response.body.actualIncome, actualIncome, "回應的實際收入不符");

    const user = await this.user();
    const [budget] = await query<{ expected_income: number | null }>(
      `SELECT expected_income FROM monthly_budgets WHERE ledger_id = $1 AND month = $2::date`,
      [user.ledgerId, `${month}-01`],
    );
    assert.equal(budget?.expected_income ?? null, expectedIncome, "monthly_budgets.expected_income 不符");

    const [income] = await query<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0)::int AS total
         FROM transactions
        WHERE ledger_id = $1 AND kind = 'income'
          AND transaction_date >= $2::date
          AND transaction_date < ($2::date + INTERVAL '1 month')::date`,
      [user.ledgerId, `${month}-01`],
    );
    assert.equal(income.total, actualIncome, `該月收入交易合計應為 ${actualIncome}`);
  },
);

// T156 `預算中 "{分類}" 標示 "{提示}"`
// 核對預算查詢回應中分類的淨使用金額為負，並標示退款超過當月消費。
Then("預算中 {string} 標示 {string}", async function (this: LedgerWorld, categoryName: string, hint: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚無預算查詢回應");
  assert.equal(response.status, 200, `預算查詢失敗（${response.status}）：${JSON.stringify(response.body)}`);
  assert.equal(hint, "退款超過當月消費", `不支援的預算提示「${hint}」`);

  const categories = response.body.categories as Array<{
    category?: { name?: string };
    used?: number;
    netNegative?: boolean;
  }>;
  const category = categories?.find((row) => row.category?.name === categoryName);
  assert.ok(category, `預算回應中找不到分類「${categoryName}」`);
  assert.equal(category.netNegative, true, `分類「${categoryName}」應標示退款超過當月消費`);
  assert.ok(typeof category.used === "number" && category.used < 0, `分類「${categoryName}」的已使用金額應小於 0，實際為 ${category.used}`);
});

// T157 `預算另列預計支出 "{計畫}" 第 {期別} 期 {金額}`
// 核對分期預計期別在預算回應的單獨列示，且該金額未計入分類已使用金額。
Then(
  '預算另列預計支出 {string} 第 {int} 期 {amount}',
  async function (this: LedgerWorld, planName: string, sequence: number, amount: number) {
    const response = this.lastResponse;
    assert.ok(response, "尚無預算查詢回應");
    assert.equal(response.status, 200, `預算查詢失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const month = response.body.month;
    assert.match(month, /^\d{4}-\d{2}$/, `預算回應月份格式不正確：${month}`);
    const user = await this.user();
    const [plan] = await query<{ plan_id: string; category_id: string; category_name: string }>(
      `SELECT p.plan_id, p.category_id, c.name AS category_name
         FROM plans p
         JOIN categories c ON c.ledger_id = p.ledger_id AND c.category_id = p.category_id
        WHERE p.ledger_id = $1 AND p.name = $2 AND p.kind = 'installment'`,
      [user.ledgerId, planName],
    );
    assert.ok(plan, `找不到分期計畫「${planName}」`);

    const [period] = await query<{ period_month: string; planned_amount: number; status: string }>(
      `SELECT to_char(period_month, 'YYYY-MM') AS period_month, planned_amount, status::text AS status
         FROM plan_periods
        WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
      [user.ledgerId, plan.plan_id, sequence],
    );
    assert.ok(period, `分期「${planName}」不存在第 ${sequence} 期`);
    assert.equal(period.period_month, month, `分期「${planName}」第 ${sequence} 期不在預算月份 ${month}`);
    assert.equal(period.planned_amount, amount, `分期「${planName}」第 ${sequence} 期的預計金額不符`);

    const upcoming = response.body.upcomingInstallments as {
      amount?: number;
      periods?: Array<{ planName?: string; sequence?: number; plannedAmount?: number; status?: string }>;
    };
    const listed = upcoming?.periods?.find((item) => item.planName === planName && item.sequence === sequence);
    assert.ok(listed, `預算回應沒有另列「${planName}」第 ${sequence} 期`);
    assert.equal(listed.plannedAmount, amount, `預算回應中的「${planName}」第 ${sequence} 期金額不符`);
    assert.equal(listed.status, period.status, `預算回應中的「${planName}」第 ${sequence} 期狀態不符`);
    assert.ok(typeof upcoming.amount === "number" && upcoming.amount >= amount, "預計支出合計未包含該期金額");

    const categoryLine = (response.body.categories as Array<{ category?: { id?: string; name?: string }; used?: number }> | undefined)
      ?.find((item) => item.category?.id === plan.category_id || item.category?.name === plan.category_name);
    assert.ok(categoryLine, `預算回應中找不到分期分類「${plan.category_name}」`);
    const [usage] = await query<{ total: number }>(
      `SELECT
         (SELECT COALESCE(SUM(t.amount), 0)::int
            FROM transactions t
           WHERE t.ledger_id = $1 AND t.category_id = $2
             AND t.kind IN ('expense', 'split_payment', 'paid_by_other')
             AND t.transaction_date >= $3::date AND t.transaction_date < ($3::date + INTERVAL '1 month')::date)
         - (SELECT COALESCE(SUM(r.self_amount), 0)::int
              FROM refunds r
              JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id
             WHERE r.ledger_id = $1 AND t.category_id = $2
               AND r.refund_date >= $3::date AND r.refund_date < ($3::date + INTERVAL '1 month')::date) AS total`,
      [user.ledgerId, plan.category_id, `${month}-01`],
    );
    assert.equal(categoryLine.used, usage.total, `分期預計金額不應計入分類「${plan.category_name}」的已使用金額`);
  },
);
