// 權威 DSL：specs/truth/features/frontend/預算/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import type { DataTable } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { parseAmount } from "../../shared/parse";
import { apiRequestCount, settle } from "../support/wait";
import { BudgetPage } from "../pages/budget.page";

const formatMoney = (amount: number) => new Intl.NumberFormat("en-US").format(amount);

// T385 `"{使用者}" 的 {月份}預算已由上月複製`
// 依 DSL 呼叫複製上月預算 API，確認目標月份建立完成。
Given(
  '{string} 的 {month}預算已由上月複製',
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string, month: string) => {
    const response = await world.api<{ month?: string; configured?: boolean; version?: number }>(
      "POST",
      `/budgets/${month}/copy-previous`,
      {},
      userName,
    );
    assert.equal(response.status, 201, `複製上月預算至 ${month} 失敗（${response.status}）`);
    assert.equal(response.body.month, month, "複製預算回傳的目標月份不符");
    assert.equal(response.body.configured, true, "複製完成後目標月份應已有預算設定");
    assert.ok(Number.isInteger(response.body.version), "複製預算回應缺少版本");
  },
);

// T404 `"{分類}" 顯示 "未設定"、已使用 {已使用}，沒有比例、進度條與超支`
// 確認未設預算的分類仍顯示實際支出，但不顯示任何預算比例或超支資訊。
Then(
  '{string} 顯示 {string}、已使用 {amount}，沒有比例、進度條與超支',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    categoryName: string,
    unsetLabel: string,
    usedAmount: number,
  ) => {
    const page = world.page;
    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const month = monthMatch[1]!;
    const money = formatMoney(usedAmount);

    const categoryRow = BudgetPage.fromCurrent(page).categoryRow(categoryName);
    await expect(categoryRow).toHaveCount(1);
    await expect(categoryRow.getByText(unsetLabel, { exact: true })).toBeVisible();
    await expect(categoryRow.getByText(`已使用 NT$ ${money}`, { exact: true })).toBeVisible();
    await expect(categoryRow.locator(".budget-progress")).toHaveCount(0);
    await expect(categoryRow.getByText(/\d+%/, { exact: true })).toHaveCount(0);
    await expect(categoryRow.getByText(/超支/, { exact: false })).toHaveCount(0);

    const response = await world.api<{
      categories?: Array<{ category: { name: string }; budgetAmount?: number | null; used?: number }>;
    }>("GET", `/budgets/${month}`);
    assert.equal(response.status, 200, `讀取 ${month} 預算狀態失敗（${response.status}）`);
    const category = response.body?.categories?.find((item) => item.category.name === categoryName);
    assert.ok(category, `預算 API 找不到「${categoryName}」分類`);
    assert.equal(category.budgetAmount, null, `「${categoryName}」應為未設定預算`);
    assert.equal(category.used, usedAmount, `「${categoryName}」權威已使用金額應為 ${usedAmount}`);
  },
);

// T393 `"{使用者}" 的 {月份} "{分類}" 預算為 {預算}、已使用 {已使用}`
// 設定指定分類額度（可為 0，代表本月不花）；若使用額大於零，再建立同月對應支出。
Given(
  '{string} 的 {month} {string} 預算為 {amount}、已使用 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    month: string,
    categoryName: string,
    budgetAmount: number,
    usedAmount: number,
  ) => {
    assert.ok(Number.isSafeInteger(budgetAmount) && budgetAmount >= 0, "分類預算不可為負數");
    assert.ok(usedAmount >= 0, "已使用金額不可為負數");
    world.currentUserName = userName;

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    const categories = settings.body.categories ?? [];
    let category = categories.find((item) => item.name === categoryName && item.kind === "expense" && !item.archived);

    if (!category) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: categoryName, kind: "expense" },
      }, userName);
      assert.equal(created.status, 201, `建立支出分類「${categoryName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, `建立支出分類「${categoryName}」的回應缺少識別`);
      category = { categoryId: created.body.categoryId, name: categoryName, kind: "expense", archived: false };
    }

    const budgetResponse = await world.api("PUT", `/budgets/${month}`, {
      ifMatch: 0,
      body: {
        totalBudget: null,
        categoryBudgets: [{ categoryId: category.categoryId, amount: budgetAmount }],
        expectedIncome: null,
      },
    }, userName);
    assert.equal(budgetResponse.status, 200, `設定 ${month}「${categoryName}」預算失敗（${budgetResponse.status}）：${JSON.stringify(budgetResponse.body)}`);

    if (usedAmount > 0) {
      const paymentSource = settings.body.paymentSources?.find((item) => item.name === "現金" && !item.archived);
      assert.ok(paymentSource?.paymentSourceId, "測試帳本缺少可用的現金付款來源");
      const title = `${categoryName}消費 ${month}`;
      const expense = await world.api<{ transactionId?: string; version?: number }>("POST", "/transactions", {
        body: {
          kind: "expense",
          amount: usedAmount,
          title,
          transactionDate: `${month}-05`,
          categoryId: category.categoryId,
          paymentMethod: "cash",
          paymentSourceId: paymentSource.paymentSourceId,
        },
      }, userName);
      assert.equal(expense.status, 201, `建立「${title}」失敗（${expense.status}）：${JSON.stringify(expense.body)}`);
      assert.ok(expense.body.transactionId, `建立「${title}」的回應缺少識別`);
      world.transactions[title] = { id: expense.body.transactionId, version: expense.body.version };
    }
  },
);

// T392 `"{使用者}" 在 {月份}購物消費 {消費}、退款 {退款}`
// 建立上月與本月購物支出，並將上月支出的退款記在本月。
Given(
  '{string} 在 {month}購物消費 {int}、退款 {int}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    month: string,
    currentSpend: number,
    refundAmount: number,
  ) => {
    world.currentUserName = userName;
    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    const categories = settings.body.categories ?? [];
    let shopping = categories.find((item) => item.name === "購物" && item.kind === "expense" && !item.archived);
    if (!shopping) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "購物", kind: "expense" },
      }, userName);
      assert.equal(created.status, 201, `建立購物分類失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, "建立購物分類的回應缺少識別");
      shopping = { categoryId: created.body.categoryId, name: "購物", kind: "expense", archived: false };
    }

    const paymentSource = settings.body.paymentSources?.find((item) => item.name === "現金" && !item.archived);
    assert.ok(paymentSource?.paymentSourceId, "測試帳本缺少可用的現金付款來源");

    const [yearText, monthText] = month.split("-");
    const previousDate = new Date(Date.UTC(Number(yearText), Number(monthText) - 2, 1));
    const previousMonth = `${previousDate.getUTCFullYear()}-${String(previousDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const previousTitle = `上月購物退款來源 ${month}`;
    const currentTitle = `本月購物消費 ${month}`;

    const createExpense = async (title: string, amount: number, transactionMonth: string) => {
      const response = await world.api<{ transactionId?: string; version?: number }>("POST", "/transactions", {
        body: {
          kind: "expense",
          amount,
          title,
          transactionDate: `${transactionMonth}-05`,
          categoryId: shopping!.categoryId,
          paymentMethod: "cash",
          paymentSourceId: paymentSource!.paymentSourceId,
        },
      }, userName);
      assert.equal(response.status, 201, `建立「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
      assert.ok(response.body.transactionId, `建立「${title}」的回應缺少識別`);
      assert.ok(Number.isInteger(response.body.version), `建立「${title}」的回應缺少版本`);
      world.transactions[title] = { id: response.body.transactionId, version: response.body.version };
      return response.body;
    };

    const previousExpense = await createExpense(previousTitle, refundAmount, previousMonth);
    await createExpense(currentTitle, currentSpend, month);

    const refundResponse = await world.api<{ refund?: { refundId?: string } }>(
      "POST",
      `/transactions/${previousExpense.transactionId}/refunds`,
      {
        ifMatch: previousExpense.version,
        body: { refundDate: `${month}-10`, amount: refundAmount, allocations: [] },
      },
      userName,
    );
    assert.equal(refundResponse.status, 201, `記錄上月購物退款失敗（${refundResponse.status}）：${JSON.stringify(refundResponse.body)}`);
    assert.ok(refundResponse.body.refund?.refundId, "退款回應缺少退款識別");
  },
);

// T390 `"{使用者}" 在 {月份}有收入 {金額}`
// 以薪資分類在指定月份建立一筆收入，供預算頁實際收入統計使用。
Given(
  '{string} 在 {month}有收入 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    month: string,
    amount: number,
  ) => {
    world.currentUserName = userName;
    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本分類失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let salary = settings.body.categories?.find(
      (category) => category.name === "薪資" && category.kind === "income" && !category.archived,
    );
    if (!salary) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "薪資", kind: "income" },
      }, userName);
      assert.equal(created.status, 201, `建立收入分類「薪資」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, "建立收入分類「薪資」的回應缺少識別");
      salary = { categoryId: created.body.categoryId, name: "薪資", kind: "income", archived: false };
    }

    const created = await world.api<{ transactionId?: string; version?: number }>("POST", "/transactions", {
      body: {
        kind: "income",
        amount,
        title: `薪資 ${month}`,
        transactionDate: `${month}-15`,
        categoryId: salary.categoryId,
      },
    }, userName);
    assert.equal(created.status, 201, `建立 ${month} 收入失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.transactionId, `建立 ${month} 收入的回應缺少識別`);
    world.transactions[`薪資 ${month}`] = { id: created.body.transactionId, version: created.body.version };
  },
);

// T389 `"{使用者}" 的 {月份}預算預計收入為 {金額}`
// 只建立預計收入；支出預算總額與分類預算維持未設定。
Given(
  "{string} 的 {month}預算預計收入為 {amount}",
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    month: string,
    expectedIncome: number,
  ) => {
    const response = await world.api("PUT", `/budgets/${month}`, {
      ifMatch: 0,
      body: { totalBudget: null, categoryBudgets: [], expectedIncome },
    }, userName);
    assert.equal(response.status, 200, `設定 ${month} 預計收入失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body?.expectedIncome, expectedIncome, "預算 API 未保存指定的預計收入");
  },
);

// T384 `"{使用者}" 的 {月份}預算如下：`
// 依表格整月設定預算，未列出的總額、分類與預計收入保持未設定。
Given(
  "{string} 的 {month}預算如下：",
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string, monthText: string, table: DataTable) => {
    const month = monthText;
    const rows = table.hashes();
    let totalBudget: number | null = null;
    let expectedIncome: number | null = null;
    const categoryNames: Array<{ name: string; amount: number }> = [];

    for (const row of rows) {
      const item = row["項目"]?.trim();
      const amountText = row["金額"];
      assert.ok(item, "預算 DataTable 的「項目」不可空白");
      assert.ok(amountText !== undefined && amountText.trim() !== "", `預算項目「${item}」缺少金額`);
      const amount = parseAmount(amountText);
      if (item === "總支出預算") totalBudget = amount;
      else if (item === "預計收入") expectedIncome = amount;
      else categoryNames.push({ name: item, amount });
    }

    const settings = await world.api("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本分類失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    const categories = (settings.body?.categories ?? []) as Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
    const categoryBudgets = categoryNames.map(({ name, amount }) => {
      const category = categories.find((candidate) => candidate.name === name && candidate.kind === "expense" && !candidate.archived);
      assert.ok(category, `找不到可用的支出分類「${name}」`);
      return { categoryId: category.categoryId, amount };
    });

    const response = await world.api("PUT", `/budgets/${month}`, {
      ifMatch: 0,
      body: { totalBudget, categoryBudgets, expectedIncome },
    }, userName);
    assert.equal(response.status, 200, `設定 ${month} 預算失敗（${response.status}）：${JSON.stringify(response.body)}`);
  },
);

// T386 `"{使用者}" 正在 {月份}預算的編輯表單`
// 開啟指定月份，依目前狀態進入既有預算編輯或空白預算編輯表單。
Given(
  "{string} 正在 {month}預算的編輯表單",
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string, month: string) => {
    const page = await world.pageFor(userName);
    world.currentUserName = userName;
    await new BudgetPage(page, month).goto();
    await settle(page);

    const editButton = page.getByRole("button", { name: "編輯預算", exact: true });
    if (await editButton.count()) {
      await editButton.click();
    } else {
      const blankStartButton = page.getByRole("button", { name: "空白開始", exact: true });
      await expect(blankStartButton).toBeVisible();
      await blankStartButton.click();
    }

    const [year, monthNumber] = month.split("-");
    const monthLabel = `${year} 年 ${Number(monthNumber)} 月`;
    await expect(page.getByRole("heading", { name: `設定 ${monthLabel} 預算`, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "儲存預算", exact: true })).toBeVisible();
  },
);

// T387 `"{使用者}" 的 {月份}預算為總支出預算 {總預算}、餐飲 {餐飲}、購物 {購物}`
// 透過權威分類識別設定總額及兩項分類預算，供後續預算頁情境使用。
Given(
  "{string} 的 {int} 年 {int} 月預算為總支出預算 {amount}、餐飲 {amount}、購物 {amount}",
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    year: number,
    monthNumber: number,
    totalBudget: number,
    diningBudget: number,
    shoppingBudget: number,
  ) => {
    const month = `${year}-${String(monthNumber).padStart(2, "0")}`;
    const settings = await world.api("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本分類失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    const categories = (settings.body?.categories ?? []) as Array<{
      categoryId: string;
      name: string;
      kind: string;
      archived: boolean;
    }>;
    for (const name of ["餐飲", "購物"]) {
      if (categories.some((item) => item.name === name && item.kind === "expense" && !item.archived)) continue;
      const created = await world.api<{ categoryId?: string; name?: string; kind?: string; archived?: boolean }>(
        "POST",
        "/categories",
        { body: { name, kind: "expense" } },
        userName,
      );
      assert.equal(created.status, 201, `建立預算分類「${name}」失敗（${created.status}）`);
      assert.ok(created.body.categoryId, `建立預算分類「${name}」的回應缺少識別`);
      categories.push({ categoryId: created.body.categoryId, name, kind: "expense", archived: false });
    }
    const categoryBudget = (name: string, amount: number) => {
      const category = categories.find((item) => item.name === name && item.kind === "expense" && !item.archived);
      assert.ok(category, `找不到可用的支出分類「${name}」`);
      return { categoryId: category.categoryId, amount };
    };

    const response = await world.api("PUT", `/budgets/${month}`, {
      ifMatch: 0,
      body: {
        totalBudget,
        categoryBudgets: [categoryBudget("餐飲", diningBudget), categoryBudget("購物", shoppingBudget)],
        expectedIncome: null,
      },
    }, userName);
    assert.equal(response.status, 200, `設定 ${month} 預算失敗（${response.status}）：${JSON.stringify(response.body)}`);
  },
);

// T388 `"{使用者}" 在 {月份}有支出：餐飲 {餐飲}、交通 {交通}`
// 依月份建立餐飲與交通兩筆支出；交通分類不新增預算設定。
Given(
  '{string} 在 {month}有支出：餐飲 {amount}、交通 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    month: string,
    diningAmount: number,
    transportAmount: number,
  ) => {
    world.currentUserName = userName;
    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    const categories = settings.body.categories ?? [];
    for (const name of ["餐飲", "交通"]) {
      if (categories.some((item) => item.name === name && item.kind === "expense" && !item.archived)) continue;
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name, kind: "expense" },
      }, userName);
      assert.equal(created.status, 201, `建立支出分類「${name}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, `建立支出分類「${name}」的回應缺少識別`);
      categories.push({ categoryId: created.body.categoryId, name, kind: "expense", archived: false });
    }

    const paymentSource = settings.body.paymentSources?.find((item) => item.name === "現金" && !item.archived);
    assert.ok(paymentSource?.paymentSourceId, "測試帳本缺少可用的現金付款來源");
    const expenseRows = [
      { categoryName: "餐飲", title: `餐飲消費 ${month}`, amount: diningAmount },
      { categoryName: "交通", title: `交通消費 ${month}`, amount: transportAmount },
    ];
    for (const expense of expenseRows) {
      const category = categories.find((item) => item.name === expense.categoryName && item.kind === "expense" && !item.archived);
      assert.ok(category, `找不到可用的支出分類「${expense.categoryName}」`);
      const response: { status: number; body: { transactionId?: string; version?: number } } = await world.api<{ transactionId?: string; version?: number }>("POST", "/transactions", {
        body: {
          kind: "expense",
          amount: expense.amount,
          title: expense.title,
          transactionDate: `${month}-05`,
          categoryId: category.categoryId,
          paymentMethod: "cash",
          paymentSourceId: paymentSource.paymentSourceId,
        },
      }, userName);
      assert.equal(response.status, 201, `建立「${expense.title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
      assert.ok(response.body.transactionId, `建立「${expense.title}」的回應缺少識別`);
      world.transactions[expense.title] = { id: response.body.transactionId, version: response.body.version };
    }
  },
);

// T391 `"{使用者}" 的 {月份}購物預算為 {金額}`
// 確保有可用的購物分類，並只設定指定月份的購物分類預算。
Given(
  '{string} 的 {month}購物預算為 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    month: string,
    amount: number,
  ) => {
    world.currentUserName = userName;
    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本分類失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    const categories = settings.body.categories ?? [];
    let shopping = categories.find((item) => item.name === "購物" && item.kind === "expense" && !item.archived);

    if (!shopping) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "購物", kind: "expense" },
      }, userName);
      assert.equal(created.status, 201, `建立購物分類失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, "建立購物分類的回應缺少識別");
      shopping = { categoryId: created.body.categoryId, name: "購物", kind: "expense", archived: false };
    }

    const response = await world.api("PUT", `/budgets/${month}`, {
      ifMatch: 0,
      body: {
        totalBudget: null,
        categoryBudgets: [{ categoryId: shopping.categoryId, amount }],
        expectedIncome: null,
      },
    }, userName);
    assert.equal(response.status, 200, `設定 ${month} 購物預算失敗（${response.status}）：${JSON.stringify(response.body)}`);
  },
);

// T394 `"{使用者}" 有分期 "{名稱}" 第 {期別} 期 {金額} 落在 {月份}且尚未入帳`
// 由目標月份與期別反推分期起始月份，並將前期標記為接續已處理，讓指定期保持待處理。
Given(
  '{string} 有分期 {string} 第 {int} 期 {amount} 落在 {month}且尚未入帳',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    userName: string,
    planName: string,
    sequence: number,
    periodAmount: number,
    targetMonth: string,
  ) => {
    assert.ok(Number.isSafeInteger(sequence) && sequence >= 1 && sequence <= 12, "分期期別必須介於第 1 至 12 期");
    world.currentUserName = userName;

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let category = settings.body.categories?.find(
      (item) => item.name === "3C" && item.kind === "expense" && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "3C", kind: "expense" },
      }, userName);
      assert.equal(created.status, 201, `建立「3C」分類失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, "建立「3C」分類的回應缺少識別");
      category = { categoryId: created.body.categoryId, name: "3C", kind: "expense", archived: false };
    }

    const paymentSource = settings.body.paymentSources?.find((item) => item.name === "現金" && !item.archived);
    assert.ok(paymentSource?.paymentSourceId, "測試帳本缺少可用的現金付款來源");

    const [year, monthNumber] = targetMonth.split("-").map(Number);
    const startDate = new Date(Date.UTC(year!, monthNumber! - sequence, 1));
    const startMonth = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const response = await world.api<{ planId?: string; periods?: Array<{
      sequence: number;
      periodMonth: string;
      plannedAmount: number;
      status: string;
      transactionId: string | null;
    }> }>("POST", "/plans/installments", {
      body: {
        name: planName,
        totalAmount: periodAmount * 12,
        totalPeriods: 12,
        startMonth,
        dayOfMonth: 1,
        categoryId: category.categoryId,
        paymentSourceId: paymentSource.paymentSourceId,
        paymentMethod: "cash",
        carryOver: { processedPeriods: sequence - 1, backfillTransactions: false },
      },
    }, userName);
    assert.equal(response.status, 201, `建立分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.ok(response.body.planId, `建立分期「${planName}」的回應缺少 planId`);
    const period = response.body.periods?.find((item) => item.sequence === sequence);
    assert.ok(period, `分期「${planName}」回應缺少第 ${sequence} 期`);
    assert.equal(period.periodMonth, targetMonth, `第 ${sequence} 期月份應為 ${targetMonth}`);
    assert.equal(period.plannedAmount, periodAmount, `第 ${sequence} 期預計金額應為 ${periodAmount}`);
    assert.equal(period.status, "pending", `第 ${sequence} 期應保持待處理`);
    assert.equal(period.transactionId, null, `待處理的第 ${sequence} 期不應連到交易`);

    world.plans[planName] = { id: response.body.planId, kind: "installment" };
  },
);

// T395 `"{使用者}" 開啟 {月份}的預算頁`
// 前往指定月份的預算頁，等待該月份 GET /budgets/{month} 完成。
When(
  '{string} 開啟 {month}的預算頁',
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string, month: string) => {
    const page = await world.pageFor(userName);
    world.currentUserName = userName;

    const budgetResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/budgets/${month}`;
    });
    await new BudgetPage(page, month).goto();
    await budgetResponse;
    await settle(page);
  },
);

// T396 `"{使用者}" 把餐飲改為 {金額} 並儲存`
// 在目前月份的編輯表單修改餐飲欄位，等待權威預算 PUT 完成並回到檢視狀態。
When(
  '{string} 把餐飲改為 {amount} 並儲存',
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string, amount: number) => {
    const page = await world.pageFor(userName);
    world.currentUserName = userName;
    const budgetPath = new URL(page.url()).pathname;
    const monthMatch = budgetPath.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${budgetPath}」不是月份預算頁`);
    const month = monthMatch[1]!;

    const response = page.waitForResponse((candidate) => {
      const url = new URL(candidate.url());
      return candidate.request().method() === "PUT"
        && url.pathname === `/api/v1/budgets/${month}`;
    });
    await BudgetPage.fromCurrent(page).categoryBudgetField("餐飲").fill(String(amount));
    await page.getByRole("button", { name: "儲存預算", exact: true }).click();
    await response;
    await settle(page);
  },
);

// T397 `"{使用者}" 填入以下預算並儲存：`
// 依 DataTable 逐欄填入總額、分類及預計收入，並等待指定月份預算 PUT 完成。
When(
  '{string} 填入以下預算並儲存：',
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string, table: DataTable) => {
    const page = await world.pageFor(userName);
    world.currentUserName = userName;
    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算編輯頁`);
    const month = monthMatch[1]!;
    const budgetPage = BudgetPage.fromCurrent(page);
    const rows = table.hashes();
    assert.ok(rows.length > 0, "預算 DataTable 至少需有一列");

    for (const row of rows) {
      const item = row["項目"]?.trim();
      const amountText = row["金額"]?.trim();
      assert.ok(item, "預算 DataTable 的「項目」不可空白");
      assert.ok(amountText, `預算項目「${item}」的金額不可空白`);
      const field = budgetPage.categoryBudgetField(item);
      assert.equal(await field.count(), 1, `編輯表單應有唯一「${item}」欄位`);
      await field.fill(String(parseAmount(amountText)));
    }

    const responsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "PUT" && url.pathname === `/api/v1/budgets/${month}`;
    });
    await page.getByRole("button", { name: "儲存預算", exact: true }).click();
    await responsePromise;
    await settle(page);
  },
);

// T398 `預算頁提供 "{選項一}" 與 "{選項二}"，且兩者都可點選`
// 確認未設定預算的起始操作可用，並以預算 API 驗證上月確實可複製。
Then(
  '預算頁提供 {string} 與 {string}，且兩者都可點選',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    firstOption: string,
    secondOption: string,
  ) => {
    const page = world.page;
    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const month = monthMatch[1]!;

    for (const option of [firstOption, secondOption]) {
      const button = page.getByRole("button", { name: option, exact: true });
      await expect(button).toBeVisible();
      await expect(button).toBeEnabled();
    }

    const response = await world.api<{
      configured?: boolean;
      previousMonthCopyable?: boolean;
    }>("GET", `/budgets/${month}`);
    assert.equal(response.status, 200, `讀取 ${month} 預算狀態失敗（${response.status}）`);
    assert.equal(response.body?.configured, false, `${month} 尚未設定預算時 configured 應為 false`);
    assert.equal(response.body?.previousMonthCopyable, true, "上月已設定預算時應可複製");
  },
);

// T399 `預算頁的 "{按鈕}" 無法點選，並說明 "{說明}"`
// 確認停用原因、強制點擊不會送出複製請求，且後端狀態仍不可複製。
Then(
  '預算頁的 {string} 無法點選，並說明 {string}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    buttonName: string,
    explanation: string,
  ) => {
    const page = world.page;
    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const month = monthMatch[1]!;
    const button = page.getByRole("button", { name: buttonName, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeDisabled();
    await expect(page.getByText(explanation, { exact: false })).toBeVisible();

    const apiRequestsBeforeClick = apiRequestCount(page);
    await button.click({ force: true });
    assert.equal(apiRequestCount(page), apiRequestsBeforeClick, "停用按鈕遭強制點擊時不應送出 API 請求");

    const response = await world.api<{ previousMonthCopyable?: boolean }>("GET", `/budgets/${month}`);
    assert.equal(response.status, 200, `讀取 ${month} 預算狀態失敗（${response.status}）`);
    assert.equal(response.body?.previousMonthCopyable, false, "上月沒有預算時 previousMonthCopyable 應為 false");
  },
);

// T400 `{月份}預算頁顯示：`
// 比對預算頁各列與 GET /budgets/{month} 的權威設定。
Then(
  '{month}預算頁顯示：',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    month: string,
    table: DataTable,
  ) => {
    const page = world.page;
    const rows = table.hashes();
    assert.ok(rows.length > 0, "預算頁 DataTable 至少需有一列");
    const expected = rows.map((row) => {
      const item = row["項目"]?.trim();
      const amountText = row["預算"]?.trim();
      assert.ok(item, "預算頁 DataTable 的「項目」不可空白");
      assert.ok(amountText, `預算項目「${item}」缺少預算金額`);
      return { item, amount: parseAmount(amountText) };
    });

    const heading = page.getByRole("heading", { name: `${month.replace("-", " 年 ")} 月 預算`, exact: true });
    await expect(heading).toBeVisible();
    for (const item of expected) {
      await expect(page.getByText(item.item, { exact: true })).toBeVisible();
      await expect(page.getByText(formatMoney(item.amount), { exact: false }).first()).toBeVisible();
    }

    const response = await world.api<{
      total?: { budgetAmount?: number | null };
      categories?: Array<{ category: { name: string }; budgetAmount?: number | null }>;
      expectedIncome?: number | null;
    }>("GET", `/budgets/${month}`);
    assert.equal(response.status, 200, `讀取 ${month} 預算狀態失敗（${response.status}）`);
    for (const item of expected) {
      const actual = item.item === "總支出預算"
        ? response.body?.total?.budgetAmount
        : item.item === "預計收入"
          ? response.body?.expectedIncome
          : response.body?.categories?.find((category) => category.category.name === item.item)?.budgetAmount;
      assert.equal(actual, item.amount, `權威預算中的「${item.item}」應為 ${item.amount}`);
    }
  },
);

// T401 `畫面提醒 "{提醒}"`
// 確認成功提示呈現分類預算超過總額提醒，且最新 API 回應確認此狀態。
Then(
  '畫面提醒 {string}',
  async ({ world }: { world: import("../support/world").FrontendWorld }, reminder: string) => {
    const page = world.page;
    const successNotice = page.getByRole("status");
    await expect(successNotice).toBeVisible();
    await expect(successNotice).toContainText(reminder);

    const response = world.lastApiResponse;
    assert.ok(response, "預算儲存後缺少最新 API 回應");
    assert.ok(response.status >= 200 && response.status < 300, `最新 API 回應應成功（${response.status}）`);
    assert.equal(response.body?.categorySumExceedsTotal, true, "最新 API 回應應指出分類預算合計超過總預算");
  },
);

// T402 `{月份}預算在帳上已儲存為總支出預算 {總預算}、餐飲 {餐飲}、購物 {購物}`
// 重新讀取權威預算狀態，確認總額與指定分類額度都已持久化。
Then(
  '{month}預算在帳上已儲存為總支出預算 {amount}、餐飲 {amount}、購物 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    month: string,
    totalAmount: number,
    diningAmount: number,
    shoppingAmount: number,
  ) => {
    const response = await world.api<{
      total?: { budgetAmount?: number | null };
      categories?: Array<{ category: { name: string }; budgetAmount?: number | null }>;
    }>("GET", `/budgets/${month}`);
    assert.equal(response.status, 200, `重新讀取 ${month} 預算失敗（${response.status}）`);
    assert.equal(response.body?.total?.budgetAmount, totalAmount, `帳上總支出預算應為 ${totalAmount}`);

    const categories = response.body?.categories ?? [];
    const dining = categories.find((item) => item.category.name === "餐飲");
    const shopping = categories.find((item) => item.category.name === "購物");
    assert.equal(dining?.budgetAmount, diningAmount, `帳上餐飲預算應為 ${diningAmount}`);
    assert.equal(shopping?.budgetAmount, shoppingAmount, `帳上購物預算應為 ${shoppingAmount}`);
  },
);

// T403 `{月份}預算頁顯示使用狀況：`
// 比對總預算與分類列的用量文字、百分比及進度條，並核對預算 API 的計算欄位。
Then(
  '{month}預算頁顯示使用狀況：',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    month: string,
    table: DataTable,
  ) => {
    const page = world.page;
    const rows = table.hashes();
    assert.ok(rows.length > 0, "預算使用狀況 DataTable 至少需有一列");

    const response = await world.api<{
      total?: { budgetAmount?: number | null; used?: number; usageRatio?: number | null; progressPercent?: number; overspentAmount?: number | null };
      categories?: Array<{ category: { name: string }; budgetAmount?: number | null; used?: number; usageRatio?: number | null; progressPercent?: number; overspentAmount?: number | null }>;
    }>("GET", `/budgets/${month}`);
    assert.equal(response.status, 200, `讀取 ${month} 預算使用狀況失敗（${response.status}）`);

    const money = formatMoney;
    for (const row of rows) {
      const item = row["項目"]?.trim();
      const budget = row["預算"]?.trim();
      const used = row["已使用"]?.trim();
      const ratio = row["使用比例"]?.trim();
      const progress = row["進度條"]?.trim();
      const overspent = row["超支"]?.trim();
      assert.ok(item && budget && used && ratio && progress && overspent, "使用狀況 DataTable 各欄皆必填");

      const budgetAmount = parseAmount(budget);
      const usedAmount = parseAmount(used);
      const ratioValue = Number(ratio.replace(/%$/, ""));
      const progressValue = Number(progress.replace(/%$/, ""));
      const overspentAmount = parseAmount(overspent);
      const totalRow = item === "總支出預算";
      const actual = totalRow
        ? response.body?.total
        : response.body?.categories?.find((category) => category.category.name === item);
      assert.ok(actual, `預算 API 找不到「${item}」使用狀況`);
      assert.equal(actual.budgetAmount, budgetAmount, `「${item}」預算額度不符`);
      assert.equal(actual.used, usedAmount, `「${item}」已使用金額不符`);
      assert.equal(actual.usageRatio, ratioValue, `「${item}」API 使用比例不符`);
      assert.equal(actual.progressPercent, progressValue, `「${item}」API 進度條比例不符`);
      assert.equal(actual.overspentAmount, overspentAmount, `「${item}」API 超支金額不符`);

      if (totalRow) {
        const panel = BudgetPage.fromCurrent(page).totalPanel();
        await expect(panel.getByRole("heading", { name: item, exact: true })).toBeVisible();
        await expect(panel.locator(".budget-used-figure .budget-expense-value")).toHaveText(`NT$ ${money(usedAmount)}`);
        await expect(panel.getByText(`${ratioValue}%`, { exact: true })).toBeVisible();
        await expect(panel.locator(".budget-progress > i")).toHaveAttribute("style", `width: ${progressValue}%;`);
        if (budgetAmount !== null) {
          const remaining = budgetAmount - usedAmount;
          await expect(panel.locator(".budget-remaining .budget-figure-label")).toHaveText(remaining < 0 ? "超支" : "剩餘");
          await expect(panel.locator(".budget-remaining .budget-remaining-value")).toHaveText(`NT$ ${money(Math.abs(remaining))}`);
        }
      } else {
        const categoryRow = BudgetPage.fromCurrent(page).categoryRow(item);
        await expect(categoryRow).toHaveCount(1);
        await expect(categoryRow.getByText(`已使用 NT$ ${money(usedAmount)}`, { exact: true })).toBeVisible();
        await expect(categoryRow.getByText(`預算 NT$ ${money(budgetAmount)}・${ratioValue}%`, { exact: true })).toBeVisible();
        await expect(categoryRow.locator(".budget-progress > i")).toHaveAttribute("style", `width: ${progressValue}%;`);
        await expect(categoryRow.locator("small")).toContainText(
          overspentAmount ? `超支 NT$ ${money(overspentAmount)}` : `剩餘 NT$ ${money(budgetAmount - usedAmount)}`,
        );
      }
    }
  },
);

// T405 `"{分類}" 沒有顯示 "預算 0 元" 或 "已超支"`
// 只檢查指定分類列，避免頁面其他預算資訊誤觸此斷言。
Then(
  '{string} 沒有顯示 {string} 或 {string}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    category: string,
    zeroBudgetLabel: string,
    overspentLabel: string,
  ) => {
    assert.equal(zeroBudgetLabel, "預算 0 元");
    assert.equal(overspentLabel, "已超支");
    const categoryRow = BudgetPage.fromCurrent(world.page).categoryRow(category);
    await expect(categoryRow).toHaveCount(1);
    const rowText = await categoryRow.innerText();
    assert.ok(!rowText.includes(zeroBudgetLabel), `「${category}」列不應顯示「${zeroBudgetLabel}」`);
    assert.ok(!rowText.includes(overspentLabel), `「${category}」列不應顯示「${overspentLabel}」`);
  },
);

// T407 `"{分類}" 的進度條為 {寬度}，另列退款 {退款}`
// 確認分類列進度條寬度與畫面退款金額，並核對預算 API 的權威欄位。
Then(
  /^"([^"]+)" 的進度條為 (\d+%)，另列退款 (\d+)$/,
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    category: string,
    width: string,
    refundText: string,
  ) => {
    const refundAmount = Number(refundText);
    assert.ok(Number.isSafeInteger(refundAmount) && refundAmount >= 0, "退款金額必須是非負整數");

    const categoryRow = BudgetPage.fromCurrent(world.page).categoryRow(category);
    await expect(categoryRow).toHaveCount(1);
    await expect(categoryRow.locator(".budget-progress > i")).toHaveAttribute("style", `width: ${width};`);
    await expect(categoryRow.locator("small")).toContainText(`退款 NT$ ${formatMoney(refundAmount)}`);

    const path = new URL(world.page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const response = await world.api<{
      categories?: Array<{ category: { name: string }; refunds?: number; progressPercent?: number }>;
    }>("GET", `/budgets/${monthMatch[1]}`);
    assert.equal(response.status, 200, `讀取預算退款狀態失敗（${response.status}）`);
    const actual = response.body?.categories?.find((item) => item.category.name === category);
    assert.ok(actual, `預算 API 找不到「${category}」使用狀況`);
    assert.equal(actual.progressPercent, Number(width.replace(/%$/, "")), `「${category}」API 進度條比例不符`);
    assert.equal(actual.refunds, refundAmount, `「${category}」API 退款金額不符`);
  },
);

// T406 `預算頁並列預計收入 {預計收入} 與實際收入 {實際收入}`
// 確認兩種收入分別位於各自標籤下，並與預算 API 權威值一致。
Then(
  '預算頁並列預計收入 {amount} 與實際收入 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    expectedIncome: number,
    actualIncome: number,
  ) => {
    const page = world.page;
    const budgetPage = BudgetPage.fromCurrent(page);
    const expectedPanel = budgetPage.incomeMetric("預計收入");
    const actualPanel = budgetPage.incomeMetric("實際收入");
    assert.equal(await expectedPanel.count(), 1, "預算收入區應有唯一的預計收入標籤");
    assert.equal(await actualPanel.count(), 1, "預算收入區應有唯一的實際收入標籤");
    await expect(expectedPanel.locator("strong")).toHaveText(`NT$ ${formatMoney(expectedIncome)}`);
    await expect(actualPanel.locator("strong")).toHaveText(`NT$ ${formatMoney(actualIncome)}`);

    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const response = await world.api<{ expectedIncome?: number | null; actualIncome?: number }>("GET", `/budgets/${monthMatch[1]}`);
    assert.equal(response.status, 200, `讀取預算收入狀態失敗（${response.status}）`);
    assert.equal(response.body?.expectedIncome, expectedIncome, "預算 API 預計收入不符");
    assert.equal(response.body?.actualIncome, actualIncome, "預算 API 實際收入不符");
  },
);

// T408 `"{分類}" 顯示 "{提示}"`
// 確認提示出現在指定分類列，並以預算 API 的 netNegative 狀態確認退款淨額。
Then(
  /^"([^"]+)" 顯示 "(?!已處理 )([^"]+)"$/,
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    categoryName: string,
    hint: string,
  ) => {
    const page = world.page;
    const categoryRow = BudgetPage.fromCurrent(page).categoryRow(categoryName);
    await expect(categoryRow).toHaveCount(1);
    await expect(categoryRow.getByText(hint, { exact: true })).toBeVisible();

    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const response = await world.api<{
      categories?: Array<{ category: { name: string }; netNegative?: boolean }>;
    }>("GET", `/budgets/${monthMatch[1]}`);
    assert.equal(response.status, 200, `讀取預算淨額狀態失敗（${response.status}）`);
    const category = response.body?.categories?.find((item) => item.category.name === categoryName);
    assert.ok(category, `預算 API 找不到「${categoryName}」分類`);
    assert.equal(category.netNegative, true, `「${categoryName}」預算 API 應標示 netNegative=true`);
  },
);

// 003 T008 `"{分類}" 顯示本月不花，{狀態} {金額}，進度條 {寬度}`
// 預算 0 的分類列：顯示「預算 NT$ 0・本月不花」、超支或剩餘金額與進度條寬度，不顯示使用百分比；
// 權威狀態以 GET /budgets/{month} 的 BudgetLine 預算 0 公式核對。
Then(
  /^"([^"]+)" 顯示本月不花，(超支|剩餘) (-?[\d,]+)，進度條 (\d+%)$/,
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    categoryName: string,
    state: string,
    amountText: string,
    width: string,
  ) => {
    const amount = parseAmount(amountText);
    const page = world.page;
    const budgetPage = BudgetPage.fromCurrent(page);
    const categoryRow = budgetPage.categoryRow(categoryName);
    await expect(categoryRow).toHaveCount(1);
    await expect(categoryRow.getByText("預算 NT$ 0・本月不花", { exact: true })).toBeVisible();
    await expect(categoryRow.locator("small")).toContainText(`${state} NT$ ${formatMoney(amount)}`);
    await expect(categoryRow.locator(".budget-progress > i")).toHaveAttribute("style", `width: ${width};`);
    const rowText = (await categoryRow.innerText()).replace(/\s+/g, " ");
    assert.ok(!/\d\s*%|Infinity|null|NaN/.test(rowText), `「${categoryName}」預算 0 不應顯示使用百分比，實際文字：${rowText}`);
    assert.ok(!rowText.includes("未設定"), `「${categoryName}」預算 0 不應顯示未設定`);

    const response = await world.api<{
      categories?: Array<{
        category: { name: string };
        budgetAmount: number | null;
        usageRatio: number | null;
        progressPercent: number | null;
        overspentAmount: number | null;
        remaining: number | null;
      }>;
    }>("GET", `/budgets/${budgetPage.month}`);
    assert.equal(response.status, 200, `讀取預算狀態失敗（${response.status}）`);
    const line = response.body?.categories?.find((item) => item.category.name === categoryName);
    assert.ok(line, `預算 API 找不到「${categoryName}」分類`);
    assert.equal(line.budgetAmount, 0, `「${categoryName}」API 預算應為 0`);
    assert.equal(line.usageRatio, null, `「${categoryName}」預算 0 的 usageRatio 應為 null`);
    assert.equal(line.progressPercent, Number(width.replace(/%$/, "")), `「${categoryName}」API 進度條比例不符`);
    if (state === "超支") assert.equal(line.overspentAmount, amount, `「${categoryName}」API 超支金額不符`);
    else assert.equal(line.remaining, amount, `「${categoryName}」API 剩餘金額不符`);
  },
);

// T409 `預算頁另列 "{名稱}" 第 {期別} 期預計支出 {金額}`
// 確認預計支出區塊顯示指定分期期數與金額，並核對預算 API 的期數資料。
Then(
  '預算頁另列 {string} 第 {int} 期預計支出 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    planName: string,
    sequence: number,
    plannedAmount: number,
  ) => {
    const page = world.page;
    const section = BudgetPage.fromCurrent(page).upcomingInstallmentsPanel();
    await expect(section).toBeVisible();
    await expect(section.getByText(`${planName} 第 ${sequence} 期`, { exact: true })).toBeVisible();
    await expect(section.getByText(`NT$ ${formatMoney(plannedAmount)}`, { exact: true })).toBeVisible();

    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const response = await world.api<{
      upcomingInstallments?: {
        amount?: number;
        periods?: Array<{ planName?: string; sequence?: number; plannedAmount?: number }>;
      };
    }>("GET", `/budgets/${monthMatch[1]}`);
    assert.equal(response.status, 200, `讀取預算預計支出失敗（${response.status}）`);
    const period = response.body?.upcomingInstallments?.periods?.find((item) =>
      item.planName === planName && item.sequence === sequence,
    );
    assert.ok(period, `預算 API 預計支出應包含「${planName}」第 ${sequence} 期`);
    assert.equal(period.plannedAmount, plannedAmount, `「${planName}」第 ${sequence} 期權威金額應為 ${plannedAmount}`);
    assert.equal(response.body?.upcomingInstallments?.amount, plannedAmount, "預算 API 預計支出合計應包含該期金額");
  },
);

// T410 `"{分類}" 的已使用仍顯示 {已使用}`
// 確認未入帳分期只列為預計支出，不會占用分類已使用金額。
Then(
  '{string} 的已使用仍顯示 {amount}',
  async (
    { world }: { world: import("../support/world").FrontendWorld },
    categoryName: string,
    usedAmount: number,
  ) => {
    const page = world.page;
    const path = new URL(page.url()).pathname;
    const monthMatch = path.match(/^\/budgets\/(\d{4}-\d{2})$/);
    assert.ok(monthMatch, `目前路徑「${path}」不是月份預算頁`);
    const month = monthMatch[1]!;
    const categoryRow = BudgetPage.fromCurrent(page).categoryRow(categoryName);
    await expect(categoryRow).toHaveCount(1);
    await expect(categoryRow.getByText(
      `已使用 NT$ ${formatMoney(usedAmount)}`,
      { exact: true },
    )).toBeVisible();

    const response = await world.api<{
      categories?: Array<{ category: { name: string }; used?: number }>;
    }>("GET", `/budgets/${month}`);
    assert.equal(response.status, 200, `讀取 ${month} 預算狀態失敗（${response.status}）`);
    const category = response.body?.categories?.find((item) => item.category.name === categoryName);
    assert.ok(category, `預算 API 找不到「${categoryName}」分類`);
    assert.equal(category.used, usedAmount, `「${categoryName}」權威已使用金額應為 ${usedAmount}`);
  },
);

Given(
  '{string} 正在 {month}的預算頁',
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string, month: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.goto(`/budgets/${month}`);
    await settle(page);
  },
);

Given(
  '下一次載入預算會失敗',
  async ({ world }: { world: import("../support/world").FrontendWorld }) => {
    const page = await world.pageFor(world.currentUserName!);
    await page.route('**/api/v1/budgets/*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }), { times: 1 });
  },
);

When(
  '{string} 切換到上一個月但預算載入失敗',
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string) => {
    const page = await world.pageFor(userName);
    const failed = page.waitForResponse((response) => /\/api\/v1\/budgets\/[^/]+$/.test(new URL(response.url()).pathname) && response.status() === 500);
    await page.getByRole("button", { name: "上一個月", exact: true }).click();
    await failed;
  },
);

Then(
  '預算頁顯示 {string} 與 {string}，且沒有其他月份的預算',
  async ({ world }: { world: import("../support/world").FrontendWorld }, message: string, button: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
    await expect(page.getByRole("button", { name: button, exact: true })).toBeVisible();
    await expect(BudgetPage.fromCurrent(page).totalPanel()).toHaveCount(0);
  },
);

Given(
  '{string} 把預算頁切換到上一個月',
  async ({ world }: { world: import("../support/world").FrontendWorld }, userName: string) => {
    const page = await world.pageFor(userName);
    const loaded = page.waitForResponse((response) => /\/api\/v1\/budgets\/[^/]+$/.test(new URL(response.url()).pathname));
    await page.getByRole("button", { name: "上一個月", exact: true }).click();
    await loaded;
    await settle(page);
  },
);

Then(
  '預算頁標題顯示 {string}',
  async ({ world }: { world: import("../support/world").FrontendWorld }, title: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  },
);
