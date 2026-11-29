// 權威 DSL：specs/truth/features/frontend/固定與分期/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import { shortDate } from "@/lib/format";
import { formatLedgerMonth } from "@/lib/ledger-month";
import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { Given, Then, When } from "../support/fixtures";
import { ScheduledPage } from "../pages";
import { selectMantineMonth, selectMantineOption } from "../support/mantine-controls";
import { categoryFromPath, categoryIdOf } from "../support/categories";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

// T420 `表單說明 "{說明}"`
// 確認固定支出表單內顯示指定的日期排程說明。
Then(
  '表單說明 {string}',
  async ({ world }: { world: FrontendWorld }, explanation: string) => {
    const form = new ScheduledPage(world.page).createForm("固定支出");
    await expect(form).toBeVisible();
    await expect(form.getByText(explanation, { exact: true })).toBeVisible();
  },
);

// T414 `"{使用者}" 正在 "{名稱}" {月份}那一期的連結既有交易面板`
// 在月份待處理清單中開啟指定計畫期的既有支出選擇面板。
Given(
  '{string} 正在 {string} {month}那一期的連結既有交易面板',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    planName: string,
    month: string,
  ) => {
    const page = await world.pageFor(userName);
    const scheduled = new ScheduledPage(page);
    await scheduled.goto();
    await settle(page);

    await selectMantineMonth(page, scheduled.monthField(), month);
    const heading = page.getByRole("heading", { name: `${formatLedgerMonth(month)}待處理`, exact: true });
    await expect(heading).toBeVisible();

    const period = scheduled.pendingPeriod(planName, month, "待處理");
    await expect(period).toHaveCount(1);
    await period.getByRole("button", { name: "連結既有支出", exact: true }).click();
    await expect(scheduled.linkPicker()).toBeVisible();
    await expect(period.getByRole("button", { name: "確認連結", exact: true })).toBeVisible();
  },
);

// T411 `"{使用者}" 正在新增固定支出的表單`
// 開啟固定與分期頁並開啟新增固定支出表單，等待表單區域可見。
Given(
  "{string} 正在新增固定支出的表單",
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    const page = await world.pageFor(userName);
    const scheduled = new ScheduledPage(page);
    await scheduled.goto();
    await settle(page);

    const openForm = scheduled.createButton("固定支出");
    await expect(openForm).toBeVisible();
    await openForm.click();
    await expect(scheduled.createForm("固定支出")).toBeVisible();
  },
);

// T413 `"{使用者}" 有分期 "{名稱}"：總金額 {金額}、{期數} 期、每期 {每期金額}，已處理 {已處理期數} 期`
// 依 DSL 預設以 2026 年 7 月起始、接續標記處理，不補建歷史交易。
Given(
  '{string} 有分期 {string}：總金額 {amount}、{int} 期、每期 {amount}，已處理 {int} 期',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    planName: string,
    totalAmount: number,
    totalPeriods: number,
    installmentAmount: number,
    processedPeriods: number,
  ) => {
    await createInstallment(world, userName, planName, totalAmount, totalPeriods, installmentAmount, "2026-07", processedPeriods);
  },
);

// 每月固定要付句型：`"{使用者}" 有分期 "{名稱}"：總金額 {金額}、{期數} 期、每期 {每期金額}，從 {月份}開始`（已處理 0 期）。
Given(
  '{string} 有分期 {string}：總金額 {amount}、{int} 期、每期 {amount}，從 {month}開始',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    planName: string,
    totalAmount: number,
    totalPeriods: number,
    installmentAmount: number,
    startMonth: string,
  ) => {
    await createInstallment(world, userName, planName, totalAmount, totalPeriods, installmentAmount, startMonth, 0);
  },
);

async function createInstallment(
  world: FrontendWorld,
  userName: string,
  planName: string,
  totalAmount: number,
  totalPeriods: number,
  installmentAmount: number,
  startMonth: string,
  processedPeriods: number,
) {
    assert.equal(totalAmount, installmentAmount * totalPeriods,
      `分期「${planName}」每期金額與總金額不符`);

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取「${userName}」帳本設定失敗（${settings.status}）`);

    let category = settings.body.categories?.find((item) =>
      item.name === "3C" && item.kind === "expense" && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "3C", kind: "expense" },
      }, userName);
      assert.equal(created.status, 201, `建立支出分類「3C」失敗（${created.status}）`);
      assert.ok(created.body.categoryId, "建立支出分類「3C」的回應缺少 categoryId");
      category = { categoryId: created.body.categoryId, name: "3C", kind: "expense", archived: false };
    }

    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === "主要信用卡" && !item.archived,
    );
    if (!paymentSource) {
      const created = await world.api<{ paymentSourceId?: string }>("POST", "/payment-sources", {
        body: { name: "主要信用卡", sourceType: "credit_card" },
      }, userName);
      assert.equal(created.status, 201, `建立付款來源「主要信用卡」失敗（${created.status}）`);
      assert.ok(created.body.paymentSourceId, "建立付款來源「主要信用卡」的回應缺少 paymentSourceId");
      paymentSource = { paymentSourceId: created.body.paymentSourceId, name: "主要信用卡", archived: false };
    }

    const response = await world.api<{ planId?: string }>("POST", "/plans/installments", {
      body: {
        name: planName,
        totalAmount,
        totalPeriods,
        startMonth,
        dayOfMonth: 1,
        categoryId: category.categoryId,
        paymentSourceId: paymentSource.paymentSourceId,
        paymentMethod: "credit_card",
        carryOver: { processedPeriods, backfillTransactions: false },
      },
    }, userName);
    assert.equal(response.status, 201,
      `建立分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.ok(response.body.planId, `建立分期「${planName}」回應缺少 planId`);
    world.plans[planName] = { id: response.body.planId };
}

// T412 `"{使用者}" 正在新增分期的表單`
// 開啟固定與分期頁並開啟新增分期表單，等待表單區域可見。
Given(
  "{string} 正在新增分期的表單",
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    const page = await world.pageFor(userName);
    const scheduled = new ScheduledPage(page);
    await scheduled.goto();
    await settle(page);

    await scheduled.createButton("分期").click();
    await expect(scheduled.createForm("分期")).toBeVisible();
  },
);

// T415 `"{使用者}" 選擇每月 {日} 日、從 {月份}開始`
// 填入固定支出表單的扣款日與開始月份，送出日期預覽請求並等待預覽更新。
When(
  '{string} 選擇每月 {int} 日、從 {month}開始',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    dayOfMonth: number,
    startMonth: string,
  ) => {
    const page = await world.pageFor(userName);
    const scheduled = new ScheduledPage(page);
    const form = scheduled.createForm("固定支出");
    await expect(form).toBeVisible();
    const previewResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === "/api/v1/plans/schedule-preview"
        && url.searchParams.get("daysOfMonth") === String(dayOfMonth)
        && url.searchParams.get("startMonth") === startMonth;
    });
    await selectMantineMonth(page, form.getByLabel("開始月份", { exact: true }), startMonth);
    await form.getByRole("group", { name: "每月扣款日", exact: true }).getByRole("button", { name: `${dayOfMonth} 日`, exact: true }).click();
    await previewResponse;
    await expect(form.getByLabel("日期預覽", { exact: true })).toBeVisible();
  },
);

// T417 `"{使用者}" 填入分期 "{名稱}"：總金額 {金額}、{期數} 期、從 {月份}開始，已付過 {已付期數} 期`
// 填入分期表單資料但不送出，等待已付期數對應的補建選擇區塊更新。
When(
  '{string} 填入分期 {string}：總金額 {amount}、{int} 期、從 {month}開始，已付過 {int} 期',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    planName: string,
    totalAmount: number,
    totalPeriods: number,
    startMonth: string,
    processedPeriods: number,
  ) => {
    const page = await world.pageFor(userName);
    const form = new ScheduledPage(page).createForm("分期");
    await expect(form).toBeVisible();
    await form.getByRole("textbox", { name: "名稱", exact: true }).fill(planName);
    await form.getByRole("textbox", { name: "分期總額", exact: true }).fill(String(totalAmount));
    await form.getByRole("textbox", { name: "總期數", exact: true }).fill(String(totalPeriods));
    await selectMantineMonth(page, form.getByRole("button", { name: "開始月份", exact: true }), startMonth);
    await form.getByRole("group", { name: "每月扣款日", exact: true }).getByRole("button", { name: "1 日", exact: true }).click();
    await form.getByRole("textbox", { name: "已付期數", exact: true }).fill(String(processedPeriods));
    await expect(form.getByText(`已付 ${processedPeriods} 期`, { exact: false })).toBeVisible();
  },
);

// T416 `"{使用者}" 對 "{名稱}" {月份}那一期快速連按兩次 "記下本次"`
// 快速連點指定期別的入帳按鈕，第二次強制點擊，並記錄完成的入帳請求數。
When(
  '{string} 對 {string} {month}那一期按記下本次後快速連按兩次 {string}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    planName: string,
    month: string,
    actionName: string,
  ) => {
    const page = await world.pageFor(userName);
    const scheduled = new ScheduledPage(page);
    world.beforeSnapshot = await world.snapshot(userName);

    await selectMantineMonth(page, scheduled.monthField(), month);
    const heading = page.getByRole("heading", { name: `${formatLedgerMonth(month)}待處理`, exact: true });
    await expect(heading).toBeVisible();

    const period = scheduled.pendingPeriod(planName, month, "待處理");
    await expect(period).toHaveCount(1);
    await period.getByRole("button", { name: "記下本次", exact: true }).click();
    const action = period.getByRole("button", { name: actionName, exact: true });
    await expect(action).toBeVisible();

    let postRequestCount = 0;
    const postResponseStatuses: number[] = [];
    const isPeriodPost = (url: string) =>
      /^\/api\/v1\/plans\/[^/]+\/periods\/\d+\/post$/.test(new URL(url).pathname);
    const countPostRequests = (request: import("@playwright/test").Request) => {
      if (request.method() === "POST" && isPeriodPost(request.url())) postRequestCount++;
    };
    page.on("request", countPostRequests);
    const countPostResponses = (response: import("@playwright/test").Response) => {
      if (isPeriodPost(response.url())) postResponseStatuses.push(response.status());
    };
    page.on("response", countPostResponses);

    const isPeriodPostRequest = (request: import("@playwright/test").Request) =>
      request.method() === "POST" && isPeriodPost(request.url());
    const firstPostResponse = page.waitForResponse((response) =>
      isPeriodPostRequest(response.request()),
    );
    await action.click({ noWaitAfter: true });
    try {
      await action.click({ force: true, noWaitAfter: true, timeout: 50 });
    } catch {
      // 這次入帳已讓期別立即停用或從待處理清單移除；繼續等待第一次請求完成。
    }
    await firstPostResponse;
    await settle(page);
    page.off("request", countPostRequests);
    page.off("response", countPostResponses);
    world.postRequestCount = postRequestCount;
    world.postRequestStatuses = postResponseStatuses;
  },
);

// T421 `帳上只有一筆 {月份}的 "{項目}" 支出 {金額}`
// 以帳務快照與分期 API 確認只新增一筆支出且該期已入帳，並核對連點請求結果。
Then(
  '帳上只有一筆 {month}的 {string} 支出 {amount}',
  async ({ world }: { world: FrontendWorld }, month: string, itemName: string, amount: number) => {
    const page = world.page;
    const snapshot = await world.snapshot(world.currentUserName);
    const matchingExpenses = (snapshot.transactions ?? []).filter((row) => {
      const transaction = row as {
        kind?: string;
        amount?: number;
        title?: string;
        transaction_date?: Date | string;
      };
      const transactionDate = transaction.transaction_date instanceof Date
        ? transaction.transaction_date.toISOString()
        : String(transaction.transaction_date ?? '');
      return transaction.kind === 'expense' && transaction.title === itemName &&
        transaction.amount === amount && transactionDate.slice(0, 7) === month;
    });
    assert.equal(matchingExpenses.length, 1,
      `${month}「${itemName}」${amount} 元支出應恰有一筆，實際 ${matchingExpenses.length} 筆`);

    assert.ok(world.plans[itemName]?.id, `找不到固定支出「${itemName}」的 planId`);
    const plan = await world.api<{ periods?: Array<{ periodMonth: string; status: string; transactionAmount: number | null }> }>(
      'GET', `/plans/${world.plans[itemName]!.id}`, {}, world.currentUserName,
    );
    assert.equal(plan.status, 200, `讀取「${itemName}」計畫失敗（${plan.status}）`);
    const period = plan.body.periods?.find((candidate) => candidate.periodMonth === month);
    assert.ok(period, `計畫「${itemName}」找不到 ${month} 期`);
    assert.equal(period.status, 'posted', `${month} 期應已入帳`);
    assert.equal(period.transactionAmount, amount, `${month} 期關聯支出金額應為 ${amount}`);

    assert.ok(world.postRequestCount <= 2,
      `快速連按最多應送出兩個入帳請求，實際 ${world.postRequestCount} 個`);
    assert.ok(world.postRequestStatuses.filter((status) => status < 400).length <= 1,
      `快速連按至多一個入帳請求可成功，實際狀態：${world.postRequestStatuses.join(', ')}`);

    const postedRow = new ScheduledPage(page).pendingPeriod(itemName, month, '已入帳');
    await expect(postedRow).toHaveCount(1);
  },
);

// T418 `"{使用者}" 選擇 {日期} 的 "{項目}" 並確認連結`
// 從候選支出中選取指定日期與項目，等待連結 API 回應並由 world 留存回應。
When(
  '{string} 選擇 {date} 的 {string} 並確認連結',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    transactionDate: string,
    itemName: string,
  ) => {
    const page = await world.pageFor(userName);
    world.beforeSnapshot = await world.snapshot(userName);
    const scheduled = new ScheduledPage(page);
    const picker = scheduled.linkPicker();
    await expect(picker).toBeVisible();

    const optionPrefix = `${shortDate(transactionDate)}・${itemName}・`;
    await picker.click();
    await page.getByRole("option").first().waitFor({ state: "visible" });
    const matchingOption = page.getByRole("option").filter({ hasText: optionPrefix });
    assert.equal(await matchingOption.count(), 1, `候選支出中找不到唯一的「${optionPrefix}」`);
    await matchingOption.click();

    const linkResponse = page.waitForResponse((response) =>
      response.request().method() === "POST" &&
      /^\/api\/v1\/plans\/[^/]+\/periods\/\d+\/link$/.test(new URL(response.url()).pathname),
    );
    await page.getByRole("button", { name: "確認連結", exact: true }).click();
    await linkResponse;
    await settle(page);
    assert.equal(world.lastApiResponse?.method, "POST", "確認連結後應記錄 POST API 回應");
    assert.match(world.lastApiResponse?.url ?? "", /\/api\/v1\/plans\/[^/]+\/periods\/\d+\/link$/);
  },
);
// T419 `表單預覽的日期依序為 "{日期清單}"`
// 依畫面預覽順序核對日期，並以同一組表單參數重查 schedule-preview 權威狀態。
Then(
  '表單預覽的日期依序為 {string}',
  async ({ world }: { world: FrontendWorld }, dateList: string) => {
    const page = world.page;
    const expectedDates = dateList.split('、').map((date) => date.trim());
    const preview = page.getByLabel('日期預覽', { exact: true });
    await expect(preview.locator('span').first()).toContainText(shortDate(expectedDates[0]!));
    const visibleDates = await preview.locator('span').allTextContents();
    expect(visibleDates.map((date) => date.replace('（月底）', '').trim()).slice(0, expectedDates.length))
      .toEqual(expectedDates.map(shortDate));

    const form = page.locator('form.form-stack');
    // 每月扣款日是 1–31 的格子，已選的格子 aria-pressed = true。
    const pressed = await form.getByRole('group', { name: '每月扣款日', exact: true }).locator('button[aria-pressed="true"]').allTextContents();
    const daysOfMonth = pressed.map((day) => day.trim()).join(',');
    const startMonthLabel = await form.getByLabel('開始月份', { exact: true }).innerText();
    const startMonthMatch = startMonthLabel.match(/(\d{4})年(\d{1,2})月/);
    assert.ok(startMonthMatch, `無法解析開始月份「${startMonthLabel}」`);
    const startMonth = `${startMonthMatch[1]}-${startMonthMatch[2].padStart(2, '0')}`;
    const response = await world.api<{ dates: Array<{ dueDate: string }> }>(
      'GET',
      '/plans/schedule-preview',
      { query: { daysOfMonth, startMonth, count: expectedDates.length } },
    );
    expect(response.status).toBe(200);
    expect(response.body.dates.map((item) => item.dueDate)).toEqual(expectedDates);
  },
);

// T422 `表單要求選擇 "{選項一}" 或 "{選項二}"`
// 確認新增分期表單內的兩個補建選項都可見且尚未選取。
Then(
  '表單要求選擇 {string} 或 {string}',
  async (
    { world }: { world: FrontendWorld },
    firstOption: string,
    secondOption: string,
  ) => {
    const form = new ScheduledPage(world.page).createForm("分期");
    await expect(form).toBeVisible();

    for (const optionName of [firstOption, secondOption]) {
      const option = form.getByRole('radio', { name: optionName, exact: true });
      await expect(option).toBeVisible();
      await expect(option).not.toBeChecked();
    }
  },
);

// T423 `"儲存" 在選擇前無法完成新增`
// 未選擇已付期數的處理方式就送出表單，確認只出現必選提示且不建立分期。
Then(
  '"儲存" 在選擇前無法完成新增',
  async ({ world }: { world: FrontendWorld }) => {
    const form = new ScheduledPage(world.page).createForm("分期");
    await expect(form).toBeVisible();
    const save = form.getByRole('button', { name: '儲存', exact: true });
    await expect(save).toBeVisible();

    let installmentPostCount = 0;
    const countInstallmentPost = (request: import('@playwright/test').Request) => {
      if (request.method() === 'POST' &&
        new URL(request.url()).pathname === '/api/v1/plans/installments') {
        installmentPostCount++;
      }
    };
    world.page.on('request', countInstallmentPost);
    try {
      await save.click();
      // 必選提示顯示在「要怎麼處理」選項下方（欄位錯誤），不是表單底部的 alert。
      await expect(form.getByText('請選擇是否補建歷史交易', { exact: true })).toBeVisible();
      // 留一段短觀察窗，避免非同步提交在 click 後才送出。
      await world.page.waitForTimeout(500);
      assert.equal(installmentPostCount, 0, '未選擇處理方式時不得送出 POST /plans/installments');
    } finally {
      world.page.off('request', countInstallmentPost);
    }
  },
);

// T424 `"{名稱}" 顯示 "{進度}"`
// 核對指定分期卡片的進度文字，並以 plans API progress 欄位作為權威狀態。
Then(
  /^"([^"]+)" 顯示 "(已處理 \d+／\d+、剩餘 \d+ 期、預計剩餘 [\d,]+)"$/,
  async ({ world }: { world: FrontendWorld }, planName: string, expectedProgress: string) => {
    const planId = world.plans[planName]?.id;
    assert.ok(planId, `找不到分期「${planName}」的 planId`);

    const match = expectedProgress.match(/^已處理\s*(\d+)／(\d+)、剩餘\s*(\d+)\s*期、預計剩餘\s*([\d,]+)$/);
    assert.ok(match, `進度格式無法解析：「${expectedProgress}」`);
    const [, processedText, totalText, remainingText, amountText] = match;
    const expected = {
      processedPeriods: Number(processedText),
      totalPeriods: Number(totalText),
      remainingPeriods: Number(remainingText),
      expectedRemainingAmount: Number(amountText!.replaceAll(',', '')),
    };

    const response = await world.api<{
      totalPeriods?: number;
      progress?: {
        processedPeriods: number;
        remainingPeriods: number;
        expectedRemainingAmount: number;
      } | null;
    }>('GET', `/plans/${planId}`, {}, world.currentUserName);
    assert.equal(response.status, 200, `讀取分期「${planName}」失敗（${response.status}）`);
    assert.equal(response.body.totalPeriods, expected.totalPeriods, 'API 分期總期數不符');
    assert.deepEqual(response.body.progress, {
      processedPeriods: expected.processedPeriods,
      remainingPeriods: expected.remainingPeriods,
      expectedRemainingAmount: expected.expectedRemainingAmount,
    }, 'API 分期進度不符');

    const card = new ScheduledPage(world.page).planCard(planName);
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(expectedProgress.replace("預計剩餘 ", "預計剩餘 NT$ "));
  },
);

// 2026-11-05 固定與分期頁改版補上的情境。
const plansMatching = async (world: FrontendWorld, name: string) => {
  const board = await world.api<{ plans?: Array<{ name?: string; plannedAmount?: number | null; status?: string }> }>("GET", "/plans?month=2026-11", {}, world.currentUserName!);
  assert.equal(board.status, 200, "讀取計畫失敗");
  return (board.body.plans ?? []).filter((plan) => plan.name === name);
};

When(
  '{string} 把 {string} 那一期實付金額改成 {amount}、入帳日期不變並確認入帳',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const period = page.locator("article.plan-period-row").filter({ hasText: planName }).filter({ hasText: "待處理" });
    await period.getByRole("button", { name: "記下本次", exact: true }).click();
    await period.getByLabel("實付金額（元）", { exact: true }).fill(String(amount));
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/post$/.test(new URL(response.url()).pathname));
    await period.getByRole("button", { name: "確認入帳", exact: true }).click();
    assert.equal((await saved).status(), 201, "入帳應成功");
    await settle(page);
  },
);

Then(
  '{string} 那一期顯示已入帳 {amount}，並可查看支出',
  async ({ world }: { world: FrontendWorld }, planName: string, amount: number) => {
    const period = world.page.locator("article.plan-period-row").filter({ hasText: planName }).filter({ hasText: "已入帳" });
    await expect(period).toHaveCount(1);
    await expect(period).toContainText(`NT$ ${amount.toLocaleString("zh-TW")}`);
    await expect(period.getByRole("link", { name: "查看支出", exact: true })).toBeVisible();
  },
);

When(
  '{string} 從計畫選單把 {string} 這期和之後的金額改成 {amount}',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.getByRole("button", { name: `管理「${planName}」`, exact: true }).click();
    await page.getByRole("menuitem", { name: "調整金額", exact: true }).click();
    const form = page.getByRole("form", { name: `調整「${planName}」的金額` });
    await form.getByRole("textbox").fill(String(amount));
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/amount$/.test(new URL(response.url()).pathname));
    await form.getByRole("button", { name: "儲存", exact: true }).click();
    assert.equal((await saved).status(), 200, "調整金額應成功");
    await settle(page);
  },
);

Then(
  '{string} 每期預計金額是 {amount}',
  async ({ world }: { world: FrontendWorld }, planName: string, amount: number) => {
    assert.equal((await plansMatching(world, planName))[0]?.plannedAmount, amount, "計畫金額不符");
    await expect(new ScheduledPage(world.page).planCard(planName)).toContainText(`NT$ ${amount.toLocaleString("zh-TW")} / 月`);
  },
);

When(
  '{string} 從計畫選單結束 {string} 並確認',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.getByRole("button", { name: `管理「${planName}」`, exact: true }).click();
    await page.getByRole("menuitem", { name: "結束計畫", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "確認結束", exact: true }).click();
    await expect(new ScheduledPage(page).planCard(planName)).toContainText("已結束");
    await settle(page);
  },
);

Then('{string} 的狀態是已結束', async ({ world }: { world: FrontendWorld }, planName: string) => {
  assert.equal((await plansMatching(world, planName))[0]?.status, "ended", "計畫狀態不符");
});

When(
  '{string} 從計畫選單刪除 {string} 並確認',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.getByRole("button", { name: `管理「${planName}」`, exact: true }).click();
    await page.getByRole("menuitem", { name: "刪除計畫", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("過去已入帳的支出會保留", { exact: false })).toBeVisible();
    const removed = page.waitForResponse((response) => response.request().method() === "DELETE");
    await dialog.getByRole("button", { name: "確認刪除", exact: true }).click();
    assert.ok((await removed).ok(), "刪除計畫應成功");
    await settle(page);
  },
);

Then('帳上沒有計畫 {string}', async ({ world }: { world: FrontendWorld }, planName: string) => {
  assert.equal((await plansMatching(world, planName)).length, 0, "計畫仍存在");
  await expect(new ScheduledPage(world.page).planCard(planName)).toHaveCount(0);
});

When(
  '{string} 略過 {string} 那一期並確認',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string) => {
    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);
    const page = await world.pageFor(userName);
    const period = page.locator("article.plan-period-row").filter({ hasText: planName });
    await period.getByRole("button", { name: "略過", exact: true }).click();
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/skip$/.test(new URL(response.url()).pathname));
    await page.getByRole("dialog").getByRole("button", { name: "確認略過", exact: true }).click();
    assert.ok((await saved).ok(), "略過應成功");
    await settle(page);
  },
);

Then('待處理沒有 {string}', async ({ world }: { world: FrontendWorld }, planName: string) => {
  // 本月已處理的期會以「已略過／已入帳」留在清單（R10），這裡只確認它不再是待處理。
  await expect(world.page.locator("article.plan-period-row").filter({ hasText: planName }).filter({ hasText: "待處理" })).toHaveCount(0);
});

let plansLoadFail = false;
Given('下一次載入固定與分期會失敗', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName!);
  plansLoadFail = true;
  await page.route((url) => url.pathname === "/api/v1/plans", (route) => (plansLoadFail ? route.abort() : route.fallback()));
});

Then('畫面說明目前無法載入固定與分期，且不顯示還沒有計畫', async ({ world }: { world: FrontendWorld }) => {
  await expect(world.page.getByText("目前無法載入固定與分期。", { exact: true })).toBeVisible();
  await expect(world.page.getByText("還沒有固定支出或分期", { exact: true })).toHaveCount(0);
});

Then('重新載入後顯示計畫 {string}', async ({ world }: { world: FrontendWorld }, planName: string) => {
  plansLoadFail = false;
  await world.page.getByRole("button", { name: "重新載入", exact: true }).click();
  await expect(new ScheduledPage(world.page).planCard(planName)).toHaveCount(1);
});

When(
  '{string} 輸入固定支出 {string} 每期 {amount}，遇到連線失敗後再按一次儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const form = new ScheduledPage(page).createForm("固定支出");
    await form.getByRole("textbox", { name: "名稱", exact: true }).fill(planName);
    await form.getByRole("textbox", { name: "每期預計金額", exact: true }).fill(String(amount));
    await form.getByRole("radiogroup", { name: "分類", exact: true }).getByRole("radio").first().click();
    await form.getByLabel(/付款來源/).click();
    await page.getByRole("option").first().click();
    await form.getByRole("group", { name: "每月扣款日", exact: true }).getByRole("button", { name: "1 日", exact: true }).click();
    await form.getByRole("button", { name: "儲存", exact: true }).click();
    await expect(form.getByRole("alert")).toContainText("連線失敗");
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/plans/fixed");
    await form.getByRole("button", { name: "儲存", exact: true }).click();
    assert.equal((await saved).status(), 201, "重按儲存應回傳前次結果");
    await settle(page);
  },
);

Then('帳上只有 {int} 個計畫 {string}', async ({ world }: { world: FrontendWorld }, count: number, planName: string) => {
  assert.equal((await plansMatching(world, planName)).length, count, "計畫數量不符");
});

Then('表單顯示每期 {amount}，尾差放在最後一期 {amount}', async ({ world }: { world: FrontendWorld }, regular: number, last: number) => {
  const form = new ScheduledPage(world.page).createForm("分期");
  await expect(form.getByText(`每期 NT$ ${regular.toLocaleString("zh-TW")}，尾差放在最後一期 NT$ ${last.toLocaleString("zh-TW")}`, { exact: true })).toBeVisible();
});

When('{string} 輸入分期總額 {amount}、{int} 期', async ({ world }: { world: FrontendWorld }, userName: string, total: number, periods: number) => {
  world.currentUserName = userName;
  const form = new ScheduledPage(await world.pageFor(userName)).createForm("分期");
  await form.getByRole("textbox", { name: "分期總額", exact: true }).fill(String(total));
  await form.getByRole("textbox", { name: "總期數", exact: true }).fill(String(periods));
});

Then('帳上沒有 {string} 的支出', async ({ world }: { world: FrontendWorld }, title: string) => {
  const records = await world.api<{ items?: Array<{ transaction?: { title?: string } }> }>("GET", "/records?recordType=expense", {}, world.currentUserName!);
  assert.equal(records.status, 200, "讀取紀錄失敗");
  assert.equal((records.body.items ?? []).filter((item) => item.transaction?.title === title).length, 0, `不應新增「${title}」的支出`);
});

// 2026-11-08 重新走查補充（R01）：付款方式跟著付款來源類型帶入。
When('{string} 在 {string} 表單選付款來源 {string}', async ({ world }: { world: FrontendWorld }, userName: string, formName: string, sourceName: string) => {
  const page = await world.pageFor(userName);
  const form = new ScheduledPage(page).createForm(formName as "固定支出" | "分期");
  await selectMantineOption(page, form.getByRole("combobox", { name: "付款來源", exact: true }), sourceName);
});

When('{string} 在 {string} 表單選付款方式 {string}', async ({ world }: { world: FrontendWorld }, userName: string, formName: string, methodName: string) => {
  const page = await world.pageFor(userName);
  const form = new ScheduledPage(page).createForm(formName as "固定支出" | "分期");
  await selectMantineOption(page, form.getByRole("combobox", { name: "付款方式", exact: true }), methodName);
});

Then('{string} 表單的付款方式是 {string}', async ({ world }: { world: FrontendWorld }, formName: string, methodName: string) => {
  const form = new ScheduledPage(world.page).createForm(formName as "固定支出" | "分期");
  await expect(form.getByRole("combobox", { name: "付款方式", exact: true })).toHaveValue(methodName);
});

// ───────────── 兩層分類（固定與分期/dsl.md「兩層分類」） ─────────────

When(
  '{string} 新增固定支出 {string} 每期 {amount}，分類選大類 {string}、子類別 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string, amount: number, group: string, child: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const form = new ScheduledPage(page).createForm("固定支出");
    await form.getByRole("textbox", { name: "名稱", exact: true }).fill(planName);
    await form.getByRole("textbox", { name: "每期預計金額", exact: true }).fill(String(amount));
    await form.getByRole("radiogroup", { name: "分類", exact: true }).getByRole("radio", { name: group, exact: true }).click();
    await form.getByRole("radiogroup", { name: `${group}的子類別`, exact: true }).getByRole("radio", { name: child, exact: true }).click();
    await form.getByLabel(/付款來源/).click();
    await page.getByRole("option").first().click();
    await form.getByRole("group", { name: "每月扣款日", exact: true }).getByRole("button", { name: "1 日", exact: true }).click();
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/plans/fixed");
    await form.getByRole("button", { name: "儲存", exact: true }).click();
    const response = await saved;
    assert.equal(response.status(), 201, `新增固定支出「${planName}」失敗（${response.status()}）`);
    assert.equal(response.request().postDataJSON().categoryId, await categoryIdOf(world, group, child), "送出的分類應是選到的子類別");
    const body = await response.json() as { planId?: string };
    assert.ok(body.planId, "新增固定支出的回應缺少 planId");
    world.memo[`plan:${planName}`] = body.planId;
    await settle(page);
  },
);

Then('固定支出 {string} 的分類是 {string}', async ({ world }: { world: FrontendWorld }, planName: string, path: string) => {
  await expect(new ScheduledPage(world.page).planCard(planName)).toContainText(path);
  const planId = world.memo[`plan:${planName}`];
  assert.equal(typeof planId, "string", `找不到固定支出「${planName}」`);
  const plan = await world.api<{ category?: { name: string; parentName?: string | null } }>("GET", `/plans/${planId}`);
  assert.equal(plan.status, 200, `讀取固定支出「${planName}」失敗（${plan.status}）`);
  assert.deepEqual({ name: plan.body.category?.name, parentName: plan.body.category?.parentName ?? null }, categoryFromPath(path), `固定支出「${planName}」的分類權威狀態不符`);
});
