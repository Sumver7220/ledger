// 權威 DSL：specs/truth/features/frontend/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import type { DataTable } from "@cucumber/cucumber";
import { expect, type Page } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { PAGE_PATHS, SETTINGS_SUBPAGES } from "../pages";
import { changedTables } from "../support/authority";
import { apiRequestCount, lastApiResponse, settle } from "../support/wait";
import type { FrontendWorld, Viewport } from "../support/world";
import { radioHitTarget } from "../support/mantine-controls";

async function openEntryForm(page: Page) {
  await page.goto(PAGE_PATHS["總覽"]!);
  await settle(page);

  const width = page.viewportSize()?.width ?? 1440;
  const openEntry = width <= 920
    ? page.getByRole("button", { name: "＋記帳" })
    : page.getByRole("button", { name: "＋ 記一筆" });
  await openEntry.click();

  const form = page.locator('[aria-label="記一筆"]');
  await form.waitFor({ state: "visible" });
  await settle(page);
  return form;
}

// 前端共用 Given：需要某個可用支出分類的 feature 都由 API fixture 確保其存在。
Given(
  '{string} 有可用支出分類 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, categoryName: string) => {
    const settings = await world.api<{
      categories?: Array<{ name: string; kind: string; archived: boolean }>;
    }>('GET', '/settings', {}, userName);
    assert.equal(settings.status, 200,
      `讀取帳本分類失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    if (settings.body.categories?.some((item) =>
      item.name === categoryName && item.kind === 'expense' && !item.archived,
    )) return;

    const created = await world.api<{ categoryId?: string }>('POST', '/categories', {
      body: { name: categoryName, kind: 'expense' },
    }, userName);
    assert.equal(created.status, 201,
      `建立支出分類「${categoryName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.categoryId, `建立支出分類「${categoryName}」的回應缺少識別`);
  },
);

// T291 `"{使用者}" 正在 "{頁面}"`
// 以已登入 fixture 直接前往指定頁面，等待該頁主要 API 請求與載入狀態完成。
Given("{string} 正在 {string}", async ({ world }: { world: FrontendWorld }, userName: string, pageName: string) => {
  const path = PAGE_PATHS[pageName];
  if (!path) throw new Error(`不支援的頁面「${pageName}」`);

  const page = await world.pageFor(userName);
  await page.goto(path);
  await settle(page);
});

// T304 `"{使用者}" 使用 {尺寸} 的螢幕登入`
// 權威 DSL：specs/truth/features/frontend/dsl.md（002 由 導覽與版面/dsl.md 移入，語意不變）。
// 解析指定 viewport，重新建立已登入的隔離 context，並載入總覽確認登入狀態。
Given(
  /^"([^"]+)" 使用 (\d+\s*×\s*\d+) 的螢幕登入$/,
  async ({ world }: { world: FrontendWorld }, userName: string, dimensions: string) => {
    const match = dimensions.match(/^\s*(\d+)\s*×\s*(\d+)\s*$/);
    if (!match) throw new Error(`螢幕尺寸格式不正確：「${dimensions}」`);

    const viewport: Viewport = { width: Number(match[1]), height: Number(match[2]) };
    if (!Number.isSafeInteger(viewport.width) || !Number.isSafeInteger(viewport.height) || viewport.width <= 0 || viewport.height <= 0) {
      throw new Error(`螢幕尺寸必須是正整數：「${dimensions}」`);
    }

    const page = await world.openContext(userName, viewport);
    world.viewport = viewport;
    await page.goto(PAGE_PATHS["總覽"]!);
    await settle(page);
    if (process.env.LEDGER_TEST) {
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    }
  },
);

// T299 `"{使用者}" 開啟 "{頁面}"`
// 依視窗寬度透過底部導覽／更多選單或桌機主要導覽前往頁面（往來款沒有入口，直接開網址），並等待資料載入完成。
When("{string} 開啟 {string}", async ({ world }: { world: FrontendWorld }, userName: string, pageName: string) => {
  const page = await world.pageFor(userName);
  const path = PAGE_PATHS[pageName];
  if (!path) throw new Error(`不支援的頁面「${pageName}」`);

  if (page.url() === "about:blank") {
    await page.goto(PAGE_PATHS["總覽"]!);
    await settle(page);
  }

  world.beforeSnapshot = await world.snapshot(userName);
  if (new URL(page.url()).pathname === path) {
    await settle(page);
    return;
  }

  // 設定子頁：先經導覽進設定總覽，再點那一列（列的名稱後面接著摘要，所以比對開頭）。
  if (SETTINGS_SUBPAGES.has(pageName)) {
    if (new URL(page.url()).pathname !== PAGE_PATHS["設定"]) await page.goto(PAGE_PATHS["設定"]!);
    await settle(page);
    await page.getByRole("link", { name: new RegExp(`^${pageName}`) }).click();
    await page.waitForURL((url) => url.pathname === path);
    await settle(page);
    return;
  }

  // 往來款已沒有導覽入口，只能從網址進入。
  if (pageName === "往來款") {
    await page.goto(path);
    await settle(page);
    return;
  }

  const narrowScreen = (page.viewportSize()?.width ?? 1440) <= 920;
  const desktopLabels: Record<string, string> = {
    總覽: "本月總覽",
    所有紀錄: "所有紀錄",
    預算: "月預算",
    分析: "分析",
    固定與分期: "固定與分期",
    帳單對帳: "帳單對帳",
    設定: "設定",
  };
  const mobileLabels: Record<string, string> = {
    總覽: "總覽",
    所有紀錄: "紀錄",
    預算: "預算",
    分析: "分析",
    固定與分期: "固定與分期",
    帳單對帳: "帳單對帳",
    設定: "設定",
  };
  const label = (narrowScreen ? mobileLabels : desktopLabels)[pageName];
  if (!label) throw new Error(`不支援的頁面「${pageName}」`);

  const navigationControl = (name: string) => page
    .getByRole("link", { name, exact: true })
    .or(page.getByRole("button", { name, exact: true }))
    .or(page.getByRole("menuitem", { name, exact: true }));

  if (narrowScreen && ["預算", "固定與分期", "帳單對帳", "設定"].includes(pageName)) {
    await navigationControl("更多").click();
  }

  const target = navigationControl(label);
  await target.click();
  await settle(page);
});

// T292 `"{使用者}" 已開啟記帳表單`
// 從總覽依視窗寬度開啟新增記帳面板，等待有名稱的表單面板可見。
Given("{string} 已開啟記帳表單", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  await openEntryForm(page);
});

// T293 `"{使用者}" 已開啟記帳表單並切換為 "{類型}"`
// 選取指定類型分頁，並等待該類型的金額欄位可見。
Given(
  "{string} 已開啟記帳表單並切換為 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, type: string) => {
    const page = await world.pageFor(userName);
    let form = page.locator('[aria-label="記一筆"]');
    if (await form.count() === 0) {
      form = await openEntryForm(page);
    }
    await settle(page);

    const typeTab = form.getByRole("tab", { name: type, exact: true });
    if (await typeTab.count() > 0) {
      await typeTab.click();
      await typeTab.waitFor({ state: "visible" });
    } else {
      const typeOption = form.getByText(type, { exact: true });
      await typeOption.click();
      await expect(form.getByRole("radio", { name: type, exact: true })).toBeChecked();
    }

    const amountField = form.getByLabel(type === "代墊" ? "付款合計（元）" : "金額（元）", { exact: true });
    await amountField.waitFor({ state: "visible" });
  },
);

// T295 `"{使用者}" 有 {日期} 的代墊付款 "{項目}" 付款合計 {金額}，分攤如下：`
// 透過 POST /split-payments 建立代墊付款與各筆來源往來，並回寫交易及往來參照。
Given(
  '{string} 有 {date} 的代墊付款 {string} 付款合計 {amount}，分攤如下：',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    transactionDate: string,
    title: string,
    paymentTotal: number,
    table: DataTable,
  ) => {
    const rows = table.hashes();
    assert.ok(rows.length > 0, "代墊付款分攤表不可為空");

    let selfShare: number | undefined;
    const sharesByName = new Map<string, number>();
    for (const [index, row] of rows.entries()) {
      const name = row["分攤"]?.trim();
      assert.ok(name, `第 ${index + 1} 列缺少分攤對象`);
      const amountText = row["金額"]?.trim().replaceAll(",", "");
      const amount = Number(amountText);
      assert.ok(amountText && /^\d+$/.test(amountText) && Number.isSafeInteger(amount),
        `第 ${index + 1} 列分攤金額不是整數`);

      if (name === "自己") {
        assert.equal(selfShare, undefined, "分攤表的「自己」只能出現一次");
        selfShare = amount;
        continue;
      }
      assert.ok(!sharesByName.has(name), `分攤對象「${name}」不可重複`);
      assert.ok(amount > 0, `分攤對象「${name}」的金額必須大於 0`);
      sharesByName.set(name, amount);
    }
    assert.ok(selfShare !== undefined, "分攤表必須包含「自己」");
    assert.ok(sharesByName.size > 0, "分攤表必須包含至少一位代墊對象");
    assert.equal(selfShare + [...sharesByName.values()].reduce((sum, amount) => sum + amount, 0), paymentTotal,
      "分攤合計必須等於付款合計");

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; sourceType: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let category = settings.body.categories?.find((item) =>
      item.name === "餐飲" && item.kind === "expense" && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "餐飲", kind: "expense" },
      }, userName);
      assert.equal(created.status, 201,
        `建立支出分類「餐飲」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, "建立支出分類「餐飲」的回應缺少 categoryId");
      category = { categoryId: created.body.categoryId, name: "餐飲", kind: "expense", archived: false };
    }

    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === "主要信用卡" && !item.archived,
    );
    if (!paymentSource) {
      const created = await world.api<{ paymentSourceId?: string; name?: string; sourceType?: string }>(
        "POST", "/payment-sources", { body: { name: "主要信用卡", sourceType: "credit_card" } }, userName,
      );
      assert.equal(created.status, 201,
        `建立付款來源「主要信用卡」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.paymentSourceId, "建立付款來源「主要信用卡」的回應缺少 paymentSourceId");
      paymentSource = {
        paymentSourceId: created.body.paymentSourceId,
        name: created.body.name ?? "主要信用卡",
        sourceType: created.body.sourceType ?? "credit_card",
        archived: false,
      };
    }

    const counterparties = await world.api<{
      items?: Array<{ counterpartyId: string; name: string }>;
    }>("GET", "/counterparties", {}, userName);
    assert.equal(counterparties.status, 200,
      `讀取往來對象失敗（${counterparties.status}）：${JSON.stringify(counterparties.body)}`);
    const shares = [...sharesByName].map(([name, amount]) => {
      const existing = counterparties.body.items?.find((item) => item.name === name);
      return {
        counterparty: existing ? { counterpartyId: existing.counterpartyId } : { newName: name },
        amount,
      };
    });

    const created = await world.api<{
      transactionId?: string;
      kind?: string;
      transactionDate?: string;
      title?: string;
      selfShare?: number;
      paymentTotal?: number;
      category?: { categoryId?: string; name?: string };
      paymentSource?: { paymentSourceId?: string; name?: string };
      shares?: Array<{ debtId: string; counterparty: { counterpartyId: string; name: string }; amount: number }>;
    }>("POST", "/split-payments", {
      body: {
        paymentTotal,
        selfShare,
        shares,
        title,
        transactionDate,
        categoryId: category.categoryId,
        paymentMethod: "credit_card",
        paymentSourceId: paymentSource.paymentSourceId,
      },
    }, userName);
    assert.equal(created.status, 201,
      `建立代墊付款「${title}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.transactionId, `建立代墊付款「${title}」的回應缺少 transactionId`);

    const stored = await world.api<{
      transactionId?: string;
      kind?: string;
      transactionDate?: string;
      title?: string;
      amount?: number;
      paymentTotal?: number;
      category?: { categoryId?: string; name?: string } | null;
      paymentSource?: { paymentSourceId?: string; name?: string } | null;
      shares?: Array<{ debtId: string; counterparty: { counterpartyId: string; name: string }; amount: number }>;
      version?: number;
    }>("GET", `/transactions/${created.body.transactionId}`, {}, userName);
    assert.equal(stored.status, 200,
      `讀取代墊付款「${title}」失敗（${stored.status}）：${JSON.stringify(stored.body)}`);
    assert.deepEqual({
      transactionId: stored.body.transactionId,
      kind: stored.body.kind,
      transactionDate: stored.body.transactionDate,
      title: stored.body.title,
      selfShare: stored.body.amount,
      paymentTotal: stored.body.paymentTotal,
      categoryId: stored.body.category?.categoryId,
      categoryName: stored.body.category?.name,
      paymentSourceId: stored.body.paymentSource?.paymentSourceId,
      paymentSourceName: stored.body.paymentSource?.name,
      shares: stored.body.shares?.map((share) => ({
        debtId: share.debtId,
        counterpartyId: share.counterparty.counterpartyId,
        counterpartyName: share.counterparty.name,
        amount: share.amount,
      })).sort((a, b) => a.counterpartyName.localeCompare(b.counterpartyName)),
    }, {
      transactionId: created.body.transactionId,
      kind: "split_payment",
      transactionDate,
      title,
      selfShare,
      paymentTotal,
      categoryId: category.categoryId,
      categoryName: "餐飲",
      paymentSourceId: paymentSource.paymentSourceId,
      paymentSourceName: "主要信用卡",
      shares: (created.body.shares ?? []).map((share) => ({
        debtId: share.debtId,
        counterpartyId: share.counterparty.counterpartyId,
        counterpartyName: share.counterparty.name,
        amount: share.amount,
      })).sort((a, b) => a.counterpartyName.localeCompare(b.counterpartyName)),
    }, `代墊付款「${title}」的權威交易資料不一致`);

    assert.deepEqual(
      (stored.body.shares ?? []).map((share) => ({ name: share.counterparty.name, amount: share.amount }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      [...sharesByName].map(([name, amount]) => ({ name, amount })).sort((a, b) => a.name.localeCompare(b.name)),
      `代墊付款「${title}」的往來分攤不符`,
    );

    world.currentUserName = userName;
    world.transactions[title] = { id: stored.body.transactionId!, version: stored.body.version };
    world.debts[title] ??= {};
    for (const share of stored.body.shares ?? []) {
      const debt = await world.api<{ debtId?: string; originalAmount?: number; occurredOn?: string; sourceTransactionId?: string | null; version?: number }>(
        "GET", `/debts/${share.debtId}`, {}, userName,
      );
      assert.equal(debt.status, 200,
        `讀取「${share.counterparty.name}」代墊往來失敗（${debt.status}）：${JSON.stringify(debt.body)}`);
      assert.equal(debt.body.originalAmount, share.amount, `「${share.counterparty.name}」代墊原始金額不符`);
      assert.equal(debt.body.sourceTransactionId, stored.body.transactionId,
        `「${share.counterparty.name}」代墊往來來源交易不符`);
      world.debts[title][share.counterparty.name] = { id: debt.body.debtId ?? share.debtId, version: debt.body.version };
    }
  },
);

// T294 `"{使用者}" 有 {日期} 的支出 "{項目}" {金額}，分類 "{分類}"`
// 以既有或新建支出分類及預設「現金」付款來源 POST /transactions，並回寫 world.transactions[項目]。
Given(
  '{string} 有 {date} 的支出 {string} {amount}，分類 {string}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    transactionDate: string,
    title: string,
    amount: number,
    categoryName: string,
  ) => {
    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let category = settings.body.categories?.find((item) =>
      item.name === categoryName && item.kind === "expense" && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: categoryName, kind: "expense" },
      }, userName);
      assert.equal(created.status, 201,
        `建立支出分類「${categoryName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, `建立支出分類「${categoryName}」的回應缺少 categoryId`);
      category = { categoryId: created.body.categoryId, name: categoryName, kind: "expense", archived: false };
    }

    const paymentSource = settings.body.paymentSources?.find((item) => item.name === "現金" && !item.archived);
    assert.ok(paymentSource?.paymentSourceId, "測試帳本缺少可用的預設現金付款來源");
    const created = await world.api<{ transactionId?: string; version?: number }>("POST", "/transactions", {
      body: {
        kind: "expense",
        amount,
        title,
        transactionDate,
        categoryId: category.categoryId,
        paymentMethod: "cash",
        paymentSourceId: paymentSource.paymentSourceId,
      },
    }, userName);
    assert.equal(created.status, 201,
      `建立支出「${title}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.transactionId, `建立支出「${title}」的回應缺少 transactionId`);
    const stored = await world.api<{
      transactionId?: string;
      kind?: string;
      amount?: number;
      title?: string;
      transactionDate?: string;
      category?: { categoryId?: string; name?: string } | null;
      paymentSource?: { paymentSourceId?: string; name?: string } | null;
    }>("GET", `/transactions/${created.body.transactionId}`, {}, userName);
    assert.equal(stored.status, 200,
      `讀取支出「${title}」失敗（${stored.status}）：${JSON.stringify(stored.body)}`);
    assert.deepEqual({
      transactionId: stored.body.transactionId,
      kind: stored.body.kind,
      amount: stored.body.amount,
      title: stored.body.title,
      transactionDate: stored.body.transactionDate,
      categoryId: stored.body.category?.categoryId,
      categoryName: stored.body.category?.name,
      paymentSourceId: stored.body.paymentSource?.paymentSourceId,
      paymentSourceName: stored.body.paymentSource?.name,
    }, {
      transactionId: created.body.transactionId,
      kind: "expense",
      amount,
      title,
      transactionDate,
      categoryId: category.categoryId,
      categoryName,
      paymentSourceId: paymentSource.paymentSourceId,
      paymentSourceName: "現金",
    }, `支出「${title}」的權威交易資料不一致`);
    world.transactions[title] = { id: created.body.transactionId, version: created.body.version };
  },
);

// T296 `"{項目}" 已有 {日期} 的退款 {金額}`
// 對 world.transactions 中既有的一般支出建立退款，並以交易查詢確認退款已落地。
Given(
  '{string} 已有 {date} 的退款 {amount}',
  async ({ world }: { world: FrontendWorld }, title: string, refundDate: string, amount: number) => {
    assert.ok(world.currentUserName, "建立退款前必須先建立指定帳本的測試資料");
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先以 Given 建立`);

    const created = await world.api<{
      refund?: { refundId: string; refundDate: string; amount: number; selfAmount: number };
    }>("POST", `/transactions/${transaction.id}/refunds`, {
      body: { refundDate, amount },
    }, world.currentUserName);
    assert.equal(created.status, 201,
      `建立「${title}」退款失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.deepEqual(created.body.refund && {
      refundDate: created.body.refund.refundDate,
      amount: created.body.refund.amount,
      selfAmount: created.body.refund.selfAmount,
    }, { refundDate, amount, selfAmount: amount },
    `「${title}」退款建立回應與 DSL 資料不一致`);

    const stored = await world.api<{
      transactionId: string;
      kind: string;
      refunds: Array<{ refundId: string; refundDate: string; amount: number; selfAmount: number }>;
    }>("GET", `/transactions/${transaction.id}`, {}, world.currentUserName);
    assert.equal(stored.status, 200,
      `讀取「${title}」退款後的交易失敗（${stored.status}）：${JSON.stringify(stored.body)}`);
    assert.equal(stored.body.transactionId, transaction.id, "退款後查到的交易 ID 不一致");
    assert.equal(stored.body.kind, "expense", "一般退款前置交易必須是支出");
    assert.ok(stored.body.refunds.some((refund) =>
      refund.refundId === created.body.refund?.refundId
        && refund.refundDate === refundDate
        && refund.amount === amount
        && refund.selfAmount === amount,
    ), `「${title}」的退款未出現在交易權威狀態`);
  },
);

// T297 `"{使用者}" 有 {日期} 的支出 "{項目}" {金額}，已連到固定支出 "{名稱}" 的 {月份}那一期`
// 建立支出與必要的固定計畫，再將該期連到支出並以計畫明細確認權威狀態。
Given(
  '{string} 有 {date} 的支出 {string} {amount}，已連到固定支出 {string} 的 {month}那一期',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    transactionDate: string,
    title: string,
    amount: number,
    planName: string,
    periodMonth: string,
  ) => {
    assert.equal(transactionDate.slice(0, 7), periodMonth,
      '支出日期必須落在要連結的固定支出月份');

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean; sourceType?: string }>;
    }>('GET', '/settings', {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let category = settings.body.categories?.find((item) =>
      item.name === '娛樂' && item.kind === 'expense' && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>('POST', '/categories', {
        body: { name: '娛樂', kind: 'expense' },
      }, userName);
      assert.equal(created.status, 201,
        `建立支出分類「娛樂」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, '建立支出分類「娛樂」的回應缺少 categoryId');
      category = { categoryId: created.body.categoryId, name: '娛樂', kind: 'expense', archived: false };
    }

    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === '主要信用卡' && !item.archived,
    );
    if (!paymentSource) {
      const created = await world.api<{ paymentSourceId?: string }>('POST', '/payment-sources', {
        body: { name: '主要信用卡', sourceType: 'credit_card' },
      }, userName);
      assert.equal(created.status, 201,
        `建立付款來源「主要信用卡」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.paymentSourceId,
        '建立付款來源「主要信用卡」的回應缺少 paymentSourceId');
      paymentSource = {
        paymentSourceId: created.body.paymentSourceId,
        name: '主要信用卡',
        archived: false,
        sourceType: 'credit_card',
      };
    }

    const createdTransaction = await world.api<{ transactionId?: string; version?: number }>(
      'POST', '/transactions', {
        body: {
          kind: 'expense',
          amount,
          title,
          transactionDate,
          categoryId: category.categoryId,
          paymentMethod: 'credit_card',
          paymentSourceId: paymentSource.paymentSourceId,
        },
      }, userName,
    );
    assert.equal(createdTransaction.status, 201,
      `建立支出「${title}」失敗（${createdTransaction.status}）：${JSON.stringify(createdTransaction.body)}`);
    assert.ok(createdTransaction.body.transactionId,
      `建立支出「${title}」的回應缺少 transactionId`);
    world.transactions[title] = {
      id: createdTransaction.body.transactionId,
      version: createdTransaction.body.version,
    };

    const storedTransaction = await world.api<{
      transactionId: string;
      kind: string;
      amount: number;
      title: string;
      transactionDate: string;
      category?: { categoryId: string };
      paymentSource?: { paymentSourceId: string };
    }>('GET', `/transactions/${createdTransaction.body.transactionId}`, {}, userName);
    assert.equal(storedTransaction.status, 200,
      `讀取支出「${title}」失敗（${storedTransaction.status}）：${JSON.stringify(storedTransaction.body)}`);
    assert.deepEqual({
      transactionId: storedTransaction.body.transactionId,
      kind: storedTransaction.body.kind,
      amount: storedTransaction.body.amount,
      title: storedTransaction.body.title,
      transactionDate: storedTransaction.body.transactionDate,
      categoryId: storedTransaction.body.category?.categoryId,
      paymentSourceId: storedTransaction.body.paymentSource?.paymentSourceId,
    }, {
      transactionId: createdTransaction.body.transactionId,
      kind: 'expense',
      amount,
      title,
      transactionDate,
      categoryId: category.categoryId,
      paymentSourceId: paymentSource.paymentSourceId,
    }, `支出「${title}」的權威交易資料不一致`);

    const board = await world.api<{
      plans?: Array<{ planId: string; kind: string; name: string }>;
    }>('GET', `/plans?month=${encodeURIComponent(periodMonth)}`, {}, userName);
    assert.equal(board.status, 200,
      `讀取「${periodMonth}」計畫失敗（${board.status}）：${JSON.stringify(board.body)}`);
    let plan = board.body.plans?.find((item) => item.name === planName);
    if (plan) {
      assert.equal(plan.kind, 'fixed', `「${planName}」已存在但不是固定支出計畫`);
    } else {
      const created = await world.api<{ planId?: string; kind?: string; name?: string; status?: string }>(
        'POST', '/plans/fixed', {
          body: {
            name: planName,
            plannedAmount: amount,
            categoryId: category.categoryId,
            paymentSourceId: paymentSource.paymentSourceId,
            paymentMethod: 'credit_card',
            dayOfMonth: 31,
            startMonth: '2026-11',
            active: true,
          },
        }, userName,
      );
      assert.equal(created.status, 201,
        `建立固定支出「${planName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.planId, `建立固定支出「${planName}」的回應缺少 planId`);
      assert.equal(created.body.kind, 'fixed', `「${planName}」建立結果不是固定支出`);
      assert.equal(created.body.status, 'active', `固定支出「${planName}」不是啟用狀態`);
      plan = { planId: created.body.planId, kind: 'fixed', name: planName };
    }

    assert.ok(plan?.planId, `找不到固定支出「${planName}」`);
    const detail = await world.api<{
      planId: string;
      kind: string;
      periods?: Array<{ sequence: number; periodMonth: string; status: string; transactionId: string | null }>;
    }>('GET', `/plans/${plan.planId}?throughMonth=${encodeURIComponent(periodMonth)}`, {}, userName);
    assert.equal(detail.status, 200,
      `讀取固定支出「${planName}」期別失敗（${detail.status}）：${JSON.stringify(detail.body)}`);
    assert.equal(detail.body.kind, 'fixed', `「${planName}」權威計畫不是固定支出`);
    const period = detail.body.periods?.find((item) => item.periodMonth === periodMonth);
    assert.ok(period, `固定支出「${planName}」找不到 ${periodMonth} 的期別`);
    assert.equal(period.status, 'pending', `${periodMonth} 期必須尚未連結交易`);

    const linked = await world.api('POST', `/plans/${plan.planId}/periods/${period.sequence}/link`, {
      body: { transactionId: createdTransaction.body.transactionId },
    }, userName);
    assert.equal(linked.status, 200,
      `連結固定支出「${planName}」${periodMonth} 期失敗（${linked.status}）：${JSON.stringify(linked.body)}`);

    const verified = await world.api<{
      planId: string;
      periods?: Array<{ sequence: number; periodMonth: string; status: string; transactionId: string | null }>;
    }>('GET', `/plans/${plan.planId}?throughMonth=${encodeURIComponent(periodMonth)}`, {}, userName);
    assert.equal(verified.status, 200,
      `重新讀取固定支出「${planName}」期別失敗（${verified.status}）：${JSON.stringify(verified.body)}`);
    const linkedPeriod = verified.body.periods?.find((item) => item.periodMonth === periodMonth);
    assert.deepEqual(linkedPeriod && {
      sequence: linkedPeriod.sequence,
      periodMonth: linkedPeriod.periodMonth,
      status: linkedPeriod.status,
      transactionId: linkedPeriod.transactionId,
    }, {
      sequence: period.sequence,
      periodMonth,
      status: 'posted',
      transactionId: createdTransaction.body.transactionId,
    }, `固定支出「${planName}」${periodMonth} 期的連結未落地`);
  },
);

// T298 `"{使用者}" 有固定支出 "{名稱}"：每月 {日} 日 {金額}，從 {月份}開始`
// 以 POST /plans/fixed 建立固定支出，並以 GET /plans/{id} 核對啟用狀態及權威欄位。
Given(
  '{string} 有固定支出 {string}：每月 {int} 日 {amount}，從 {month}開始',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    planName: string,
    dayOfMonth: number,
    plannedAmount: number,
    startMonth: string,
  ) => {
    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>('GET', '/settings', {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let category = settings.body.categories?.find((item) =>
      item.name === '娛樂' && item.kind === 'expense' && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>('POST', '/categories', {
        body: { name: '娛樂', kind: 'expense' },
      }, userName);
      assert.equal(created.status, 201,
        `建立支出分類「娛樂」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, '建立支出分類「娛樂」的回應缺少 categoryId');
      category = { categoryId: created.body.categoryId, name: '娛樂', kind: 'expense', archived: false };
    }

    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === '主要信用卡' && !item.archived,
    );
    if (!paymentSource) {
      const created = await world.api<{ paymentSourceId?: string }>('POST', '/payment-sources', {
        body: { name: '主要信用卡', sourceType: 'credit_card' },
      }, userName);
      assert.equal(created.status, 201,
        `建立付款來源「主要信用卡」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.paymentSourceId,
        '建立付款來源「主要信用卡」的回應缺少 paymentSourceId');
      paymentSource = { paymentSourceId: created.body.paymentSourceId, name: '主要信用卡', archived: false };
    }

    const created = await world.api<{
      planId?: string;
      kind?: string;
      name?: string;
      status?: string;
      plannedAmount?: number;
      dayOfMonth?: number;
      startMonth?: string;
      category?: { categoryId?: string };
      paymentSource?: { paymentSourceId?: string };
    }>('POST', '/plans/fixed', {
      body: {
        name: planName,
        plannedAmount,
        categoryId: category.categoryId,
        paymentSourceId: paymentSource.paymentSourceId,
        paymentMethod: 'credit_card',
        dayOfMonth,
        startMonth,
        active: true,
      },
    }, userName);
    assert.equal(created.status, 201,
      `建立固定支出「${planName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.planId, `建立固定支出「${planName}」的回應缺少 planId`);
    assert.deepEqual({
      kind: created.body.kind,
      name: created.body.name,
      status: created.body.status,
      plannedAmount: created.body.plannedAmount,
      dayOfMonth: created.body.dayOfMonth,
      startMonth: created.body.startMonth,
      categoryId: created.body.category?.categoryId,
      paymentSourceId: created.body.paymentSource?.paymentSourceId,
    }, {
      kind: 'fixed',
      name: planName,
      status: 'active',
      plannedAmount,
      dayOfMonth,
      startMonth,
      categoryId: category.categoryId,
      paymentSourceId: paymentSource.paymentSourceId,
    }, `建立固定支出「${planName}」的回應內容不符`);

    const stored = await world.api<{
      planId: string;
      kind: string;
      name: string;
      status: string;
      plannedAmount: number | null;
      dayOfMonth: number;
      startMonth: string;
      category?: { categoryId: string };
      paymentSource?: { paymentSourceId: string };
    }>('GET', `/plans/${created.body.planId}`, {}, userName);
    assert.equal(stored.status, 200,
      `讀取固定支出「${planName}」權威狀態失敗（${stored.status}）：${JSON.stringify(stored.body)}`);
    assert.deepEqual({
      planId: stored.body.planId,
      kind: stored.body.kind,
      name: stored.body.name,
      status: stored.body.status,
      plannedAmount: stored.body.plannedAmount,
      dayOfMonth: stored.body.dayOfMonth,
      startMonth: stored.body.startMonth,
      categoryId: stored.body.category?.categoryId,
      paymentSourceId: stored.body.paymentSource?.paymentSourceId,
    }, {
      planId: created.body.planId,
      kind: 'fixed',
      name: planName,
      status: 'active',
      plannedAmount,
      dayOfMonth,
      startMonth,
      categoryId: category.categoryId,
      paymentSourceId: paymentSource.paymentSourceId,
    }, `固定支出「${planName}」的權威狀態不符`);

    world.plans[planName] = { id: created.body.planId };
  },
);

// T300 `"{使用者}" 點選 "{按鈕}"`
// 透過可存取名稱點選按鈕或連結，保存操作前快照並等待請求、導覽或面板完成。
When(
  "{string} 點選 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, accessibleName: string) => {
    const page = await world.pageFor(userName);
    world.beforeSnapshot = await world.snapshot(userName);

    const button = page.getByRole("button", { name: accessibleName, exact: true });
    const link = page.getByRole("link", { name: accessibleName, exact: true });
    // 沒有同名按鈕或連結時，才接受同名的單選項（例如分析頁範圍的「自訂」）。
    const radio = page.getByRole("radio", { name: accessibleName, exact: true });
    const [buttonCount, linkCount] = await Promise.all([button.count(), link.count()]);
    const radioCount = buttonCount + linkCount === 0 ? await radio.count() : 0;
    assert.equal(
      buttonCount + linkCount + radioCount,
      1,
      `應恰有一個按鈕或連結可存取名稱為「${accessibleName}」，實際按鈕 ${buttonCount} 個、連結 ${linkCount} 個`,
    );

    const dialogCountBefore = await page.getByRole("dialog").count();
    const regionCountBefore = await page.getByRole("region").count();
    const urlBefore = page.url();
    const requestCountBefore = apiRequestCount(page);
    // radio 若是 Mantine 的隱藏 input（Chip、SegmentedControl），點它關聯的 label。
    await (buttonCount === 1 ? button : linkCount === 1 ? link : await radioHitTarget(radio)).click();
    await settle(page);

    if (page.url() !== urlBefore) {
      await page.getByRole("main").waitFor({ state: "visible" });
    }
    if (await page.getByRole("dialog").count() > dialogCountBefore) {
      await page.getByRole("dialog").last().waitFor({ state: "visible" });
    }
    if (await page.getByRole("region").count() > regionCountBefore) {
      await page.getByRole("region").last().waitFor({ state: "visible" });
    }
    // 多人情境時點的不一定是目前使用者的頁面，要看被點的那一頁。
    if (apiRequestCount(page) > requestCountBefore) {
      assert.ok(lastApiResponse(page), `點選「${accessibleName}」送出請求後沒有記錄 API 回應`);
    }
  },
);

// T301 `帳本內容與操作前相同`
// 重新取得權威帳務快照並逐表比對；同時確認失敗操作沒有顯示成功訊息。
Then("帳本內容與操作前相同", async ({ world }: { world: FrontendWorld }) => {
  assert.ok(world.currentUserName, "找不到目前操作的使用者");
  assert.ok(world.beforeSnapshot, "找不到操作前帳本快照");
  const afterSnapshot = await world.snapshot(world.currentUserName);
  const operationalImportTables = new Set([
    "statement_imports",
    "statement_import_rows",
    "data_imports",
    "data_import_mappings",
  ]);
  assert.deepEqual(
    changedTables(world.beforeSnapshot, afterSnapshot).filter((table) => !operationalImportTables.has(table)),
    [],
    "操作後帳務表內容與操作前不同",
  );
  assert.equal(
    await world.page.getByText("已儲存", { exact: true }).isVisible(),
    false,
    "拒絕操作不得顯示「已儲存」",
  );
});

// T302 `畫面顯示錯誤 "{錯誤}"`
// 確認頁面錯誤區、最近 API 權威錯誤與成功提示狀態一致。
Then("畫面顯示錯誤 {string}", async ({ world }: { world: FrontendWorld }, expectedMessage: string) => {
  const page = world.page;
  await expect(page.getByRole("alert").getByText(expectedMessage, { exact: true })).toBeVisible();

  const response = world.lastApiResponse;
  assert.ok(response, "畫面顯示錯誤後沒有記錄 API 回應");
  assert.ok(response.status >= 400, `錯誤操作應回傳錯誤狀態碼，實際為 ${response.status}`);
  assert.equal(response.body?.error?.message, expectedMessage, "畫面錯誤應與 API 權威錯誤訊息一致");
  await expect(page.getByRole("status")).toHaveCount(0);
});

// T303 `確認面板顯示 "{原因}"，且 "確認刪除" 無法點選`
// 核對阻擋面板與 change-impact 權威回應；強制嘗試點擊時攔截 DELETE 以避免測試資料被刪除。
Then(
  '確認面板顯示 {string}，且 "確認刪除" 無法點選',
  async ({ world }: { world: FrontendWorld }, expectedReason: string) => {
    const page = world.page;
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    await expect(panel.getByText(expectedReason, { exact: true })).toBeVisible();

    const confirmButton = panel.getByRole("button", { name: "確認刪除", exact: true });
    await expect(confirmButton).toBeDisabled();
    const actionLinks = panel.getByRole("link", { name: "前往處理", exact: true });
    const actionButtons = panel.getByRole("button", { name: "前往處理", exact: true });
    assert.equal(
      (await actionLinks.count()) + (await actionButtons.count()),
      1,
      '阻擋面板應提供唯一的「前往處理」操作',
    );

    const response = world.lastApiResponse;
    assert.ok(response, "顯示刪除阻擋面板後沒有記錄 API 回應");
    assert.equal(response.method, "POST", "刪除阻擋理由應由 POST /change-impact 提供");
    assert.equal(new URL(response.url).pathname, "/api/v1/change-impact");
    assert.equal(response.status, 200, "查詢刪除影響應成功回應");
    assert.equal(response.body?.blocked, true, "change-impact 應標示操作會被阻擋");
    assert.ok(
      response.body?.blockingReasons?.some((item: { message?: string }) => item.message === expectedReason),
      "change-impact 阻擋原因應與面板文案一致",
    );

    const deleteAttempts: string[] = [];
    const guardDelete = async (route: import("@playwright/test").Route) => {
      const request = route.request();
      if (request.method() === "DELETE") {
        deleteAttempts.push(request.url());
        await route.abort();
        return;
      }
      await route.continue();
    };
    await page.route("**/api/v1/**", guardDelete);
    try {
      await confirmButton.click({ force: true, timeout: 1_000 }).catch(() => undefined);
      await settle(page);
    } finally {
      await page.unroute("**/api/v1/**", guardDelete);
    }
    assert.deepEqual(deleteAttempts, [], '強制嘗試點選停用的「確認刪除」不得送出 DELETE');
  },
);
