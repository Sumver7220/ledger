// 權威 DSL：specs/truth/features/frontend/往來/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import type { DataTable } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { parseAmount, parseDate } from "../../shared/parse";
import { shortDate } from "@/lib/format";
import { BalancePage, BalancesPage } from "../pages";
import { Given, Then, When } from "../support/fixtures";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

// T368：依 DataTable 逐筆透過 API 建立手動往來；已結清金額另建立結清紀錄。
Given(
  '{string} 有以下往來：',
  async ({ world }: { world: FrontendWorld }, userName: string, table: DataTable) => {
    world.currentUserName = userName;
    const rows = table.hashes();
    assert.ok(rows.length > 0, "往來 DataTable 不可為空");

    for (const [index, row] of rows.entries()) {
      const displayName = row["對象"]?.trim();
      const direction = row["方向"]?.trim();
      assert.ok(displayName, `第 ${index + 1} 列缺少對象`);
      assert.ok(direction, `第 ${index + 1} 列缺少方向`);
      // DSL 的「第 2 位」是同名對象索引提示；API 以相同名稱建立另一個獨立對象。
      const counterpartyName = displayName.replace(/（第\s*\d+\s*位）$/, "");
      const apiDirection = direction === "借給別人" ? "lent" : direction === "向別人借" ? "borrowed" : undefined;
      assert.ok(apiDirection, `不支援的往來方向「${direction}」`);

      const originalAmount = parseAmount(row["原始金額"] ?? "");
      const settledAmount = parseAmount(row["已結清"] ?? "");
      const occurredOn = parseDate(row["發生日期"] || "2026-10-05");
      assert.ok(originalAmount > 0, `第 ${index + 1} 列原始金額必須大於 0`);
      assert.ok(settledAmount >= 0 && settledAmount <= originalAmount,
        `第 ${index + 1} 列已結清金額必須介於 0 與原始金額之間`);

      const created = await world.api<{
        debtId?: string;
        counterparty?: { counterpartyId?: string; name?: string };
        direction?: string;
        originalAmount?: number;
      }>("POST", "/debts", {
        body: {
          counterparty: { newName: counterpartyName },
          direction: apiDirection,
          originalAmount,
          occurredOn,
        },
      }, userName);
      assert.equal(created.status, 201,
        `建立「${displayName}」往來失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.debtId, `建立「${displayName}」往來回應缺少 debtId`);
      assert.ok(created.body.counterparty?.counterpartyId,
        `建立「${displayName}」往來回應缺少 counterpartyId`);
      assert.equal(created.body.direction, apiDirection, `「${displayName}」往來方向不符`);
      assert.equal(created.body.originalAmount, originalAmount, `「${displayName}」往來原始金額不符`);

      const debtRef = { id: created.body.debtId, counterpartyId: created.body.counterparty.counterpartyId };
      const debtsForName = world.debts[counterpartyName] ??= {};
      let key = `${apiDirection}:${occurredOn}`;
      for (let suffix = 2; key in debtsForName; suffix += 1) key = `${apiDirection}:${occurredOn}#${suffix}`;
      debtsForName[key] = debtRef;

      if (settledAmount > 0) {
        const settlement = await world.api<{ originalAmount?: number; settledAmount?: number }>(
          "POST",
          `/debts/${created.body.debtId}/settlements`,
          { body: { amount: settledAmount, settledOn: "2026-11-25" } },
          userName,
        );
        assert.equal(settlement.status, 201,
          `建立「${displayName}」結清失敗（${settlement.status}）：${JSON.stringify(settlement.body)}`);
        assert.equal(settlement.body.originalAmount, originalAmount, `「${displayName}」結清後原始金額不符`);
        assert.equal(settlement.body.settledAmount, settledAmount, `「${displayName}」結清後已結清金額不符`);
      }
    }

    const existingPage = world.pages[(await world.user(userName)).name];
    if (existingPage) {
      await existingPage.reload();
      await settle(existingPage);
    }
  },
);

// T376：逐列比對往來款畫面與 GET /debts 的權威資料。
Then(
  '往來款頁顯示：',
  async ({ world }: { world: FrontendWorld }, table: DataTable) => {
    const rows = table.hashes();
    assert.ok(rows.length > 0, "往來款 DataTable 不可為空");

    const response = await world.api<{
      receivable?: { items?: Array<{ counterparty: { name: string }; direction: string; originalAmount: number; settledAmount: number; remainingAmount: number }> };
      payable?: { items?: Array<{ counterparty: { name: string }; direction: string; originalAmount: number; settledAmount: number; remainingAmount: number }> };
    }>("GET", "/debts", {}, world.currentUserName);
    assert.equal(response.status, 200, `讀取往來款失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const debts = [
      ...(response.body.receivable?.items ?? []),
      ...(response.body.payable?.items ?? []),
    ];
    const page = world.page;
    await expect(page).toHaveURL(/\/balances(?:\?.*)?$/);
    for (const [index, expected] of rows.entries()) {
      const name = expected["對象"]?.trim();
      const direction = expected["方向"]?.trim();
      assert.ok(name, `第 ${index + 1} 列缺少對象`);
      assert.ok(direction, `第 ${index + 1} 列缺少方向`);
      const apiDirection = direction === "借給別人" ? "lent" : direction === "向別人借" ? "borrowed" : undefined;
      assert.ok(apiDirection, `第 ${index + 1} 列有不支援的方向「${direction}」`);
      const originalAmount = parseAmount(expected["原始金額"] ?? "");
      const settledAmount = parseAmount(expected["已結清"] ?? "");
      const remainingAmount = parseAmount(expected["剩餘"] ?? "");
      const debt = debts.find((item) => item.counterparty.name === name.replace(/（第\s*\d+\s*位）$/, "")
        && item.direction === apiDirection
        && item.originalAmount === originalAmount
        && item.settledAmount === settledAmount
        && item.remainingAmount === remainingAmount);
      assert.ok(debt, `GET /debts 找不到「${name}」${direction}、原始 ${originalAmount}、已結清 ${settledAmount}、剩餘 ${remainingAmount} 的往來`);

      const sideOption = page.getByRole("radio", { name: direction === "借給別人" ? "待收回" : "待歸還", exact: true });
      await page.getByRole("radiogroup", { name: "往來款類型" })
        .getByText(direction === "借給別人" ? "待收回" : "待歸還", { exact: true }).click();
      await expect(sideOption).toBeChecked();
      const visibleCards = page.locator(".debt-row");
      const sideRows = rows.filter((row) => row["方向"]?.trim() === direction);
      // 切換方向後列表會重新載入；用會重試的 toHaveCount 等到畫面穩定，不在載入途中數列數。
      await expect(visibleCards, `往來款 ${direction} 畫面列數與 DataTable 不一致`).toHaveCount(sideRows.length);
      const cardCandidates = visibleCards.filter({ hasText: name }).filter({ hasText: direction });
      const matchingCards = cardCandidates.filter({ hasText: new RegExp(`(?:^|\\D)${originalAmount.toLocaleString("en-US")}(?:\\D|$)`) });
      await expect(matchingCards, `畫面找不到唯一的「${name}」往來列`).toHaveCount(1);
      const text = (await matchingCards.innerText()).replace(/\s+/g, " ").trim();
      assert.ok(text.includes(name), `往來列沒有顯示對象「${name}」`);
      assert.ok(text.includes(money(originalAmount)), `「${name}」列原始金額與 GET /debts 不一致`);
      assert.ok(text.includes("已結清"), `「${name}」列沒有顯示已結清金額`);
      assert.ok(text.includes(money(settledAmount)), `「${name}」列已結清金額與 GET /debts 不一致`);
      assert.ok(text.includes(money(remainingAmount)), `「${name}」列剩餘金額與 GET /debts 不一致`);
    }
  },
);

// T377：驗證合計卡同時符合 GET /debts 的權威合計，並標示截至目前。
Then(
  '合計卡顯示待收回 {amount}、待歸還 {amount}，並標示 {string}',
  async (
    { world }: { world: FrontendWorld },
    expectedReceivable: number,
    expectedPayable: number,
    label: string,
  ) => {
    const response = await world.api<{
      receivable?: { total?: number; items?: Array<{ remainingAmount: number }> };
      payable?: { total?: number; items?: Array<{ remainingAmount: number }> };
    }>("GET", "/debts", {}, world.currentUserName);
    assert.equal(response.status, 200,
      `讀取往來款合計失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const receivable = response.body.receivable;
    const payable = response.body.payable;
    assert.ok(receivable && payable, "GET /debts 回應缺少待收回或待償還合計");
    assert.equal(receivable.total, expectedReceivable, "GET /debts 待收回合計不符預期");
    assert.equal(payable.total, expectedPayable, "GET /debts 待償還合計不符預期");
    assert.equal(receivable.items?.reduce((sum, item) => sum + item.remainingAmount, 0), expectedReceivable,
      "GET /debts 待收回合計與往來明細剩餘金額加總不一致");
    assert.equal(payable.items?.reduce((sum, item) => sum + item.remainingAmount, 0), expectedPayable,
      "GET /debts 待償還合計與往來明細剩餘金額加總不一致");

    const page = world.page;
    await expect(page).toHaveURL(/\/balances(?:\?.*)?$/);
    const receivableCard = page.locator(".debt-summary .budget-figure").filter({ hasText: "待收回" });
    const payableCard = page.locator(".debt-summary .budget-figure").filter({ hasText: "待歸還" });
    await expect(receivableCard).toHaveCount(1);
    await expect(payableCard).toHaveCount(1);
    await expect(receivableCard.getByText(money(expectedReceivable), { exact: true })).toBeVisible();
    await expect(payableCard.getByText(money(expectedPayable), { exact: true })).toBeVisible();
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  },
);

// T378：核對結清面板錯誤文字與拒絕結清的 API 權威回應。
Then(
  '結清面板顯示錯誤 {string}',
  async ({ world }: { world: FrontendWorld }, error: string) => {
    const page = world.page;
    const panel = page.getByRole("region", { name: "結清" });
    await expect(panel).toBeVisible();
    await expect(panel.getByText(error, { exact: true })).toBeVisible();

    const response = world.lastApiResponse;
    assert.ok(response, "結清拒絕後沒有記錄 API 回應");
    assert.equal(response.method, "POST", "結清錯誤應來自 POST API 回應");
    assert.match(response.url, /\/api\/v1\/debts\/[^/]+\/settlements$/,
      "結清錯誤不是來自建立結清 API");
    assert.equal(response.status, 422, "超過剩餘金額應回應 422");
    assert.equal(response.body?.error?.code, "EXCEEDS_REMAINING",
      "結清拒絕錯誤碼不符");
    assert.equal(response.body?.error?.message, error,
      "結清錯誤原文與 API message 不一致");

    const remainingText = error.match(/剩餘\s+([\d,]+)/)?.[1];
    assert.ok(remainingText, `錯誤原文缺少剩餘金額：「${error}」`);
    assert.equal(response.body?.error?.details?.remainingAmount, parseAmount(remainingText),
      "結清錯誤原文與 API details.remainingAmount 不一致");
  },
);

// T379：確認結清遭拒後面板保持開啟，輸入金額仍可修改。
Then(
  '結清面板仍開啟，金額欄仍為 {amount}',
  async ({ world }: { world: FrontendWorld }, amount: number) => {
    const panel = world.page.getByRole("region", { name: "結清" });
    await expect(panel).toBeVisible();

    const amountInput = panel.getByRole("textbox");
    await expect(amountInput).toBeVisible();
    await expect(amountInput).toHaveValue(String(amount));
    await expect(amountInput).toBeEnabled();
  },
);

// T380：確認「回到原付款」連結進入指定交易明細頁。
Then(
  '畫面進入 {string} 的明細頁',
  async ({ world }: { world: FrontendWorld }, title: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易`);

    const page = world.page;
    await expect(page).toHaveURL(new RegExp(`/records/${transaction.id}(?:[?#].*)?$`));
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  },
);

// T381：代墊往來明細須顯示來源，並隱藏手動往來的修改與刪除操作。
Then(
  '往來明細頁顯示 {string}，且沒有 "修改" 與 "刪除"',
  async ({ world }: { world: FrontendWorld }, sourceDescription: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const sourceMatch = sourceDescription.match(/^此往來由「(.+)」產生$/);
    assert.ok(sourceMatch, `不支援的往來來源說明「${sourceDescription}」`);
    const transaction = world.transactions[sourceMatch[1]];
    assert.ok(transaction?.id, `找不到來源說明所指的「${sourceMatch[1]}」交易`);

    const page = world.page;
    const debtId = new URL(page.url()).pathname.match(/^\/balances\/([^/]+)$/)?.[1];
    assert.ok(debtId, `目前頁面不是往來明細頁：${page.url()}`);
    await expect(page.getByText(sourceDescription, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "修改", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "刪除", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "回到原付款", exact: true })).toBeVisible();

    const authoritative = await world.api<{
      managedBy?: string;
      sourceTransactionId?: string | null;
    }>("GET", `/debts/${debtId}`, {}, world.currentUserName);
    assert.equal(authoritative.status, 200,
      `讀取往來來源權威資料失敗（${authoritative.status}）：${JSON.stringify(authoritative.body)}`);
    assert.notEqual(authoritative.body.managedBy, "manual", "來源往來不可由手動資料管理");
    assert.equal(authoritative.body.sourceTransactionId, transaction.id,
      "往來 API 來源交易與顯示說明不一致");
  },
);

// T382：同時以 GET /debts/{id} 的結清清單及明細頁歷史列核對指定收回紀錄。
Then(
  '結清歷史顯示 {string}',
  async ({ world }: { world: FrontendWorld }, record: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const match = record.match(/^(\d{4}-\d{2}-\d{2}) 收回 ([\d,]+)$/);
    assert.ok(match, `不支援的結清歷史格式「${record}」`);
    const [, settledOn, amountText] = match;
    const amount = parseAmount(amountText);
    const debtId = new URL(world.page.url()).pathname.match(/^\/balances\/([^/]+)$/)?.[1];
    assert.ok(debtId, `目前頁面不是往來明細頁：${world.page.url()}`);

    const response = await world.api<{
      settlements?: Array<{ settledOn: string; amount: number }>;
    }>("GET", `/debts/${debtId}`, {}, world.currentUserName);
    assert.equal(response.status, 200,
      `讀取往來結清歷史失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const apiMatches = (response.body.settlements ?? []).filter((item) =>
      item.settledOn === settledOn && Number(item.amount) === amount,
    );
    assert.equal(apiMatches.length, 1,
      `GET /debts/${debtId} 應恰有一筆 ${settledOn} 收回 ${amount} 的結清紀錄`);

    const page = world.page;
    const historyRows = page.locator(".settlement-history > li")
      .filter({ hasText: shortDate(settledOn) })
      .filter({ hasText: "收回" })
      .filter({ hasText: money(amount) });
    await expect(historyRows).toHaveCount(1);
  },
);

function money(amount: number): string {
  return `NT$ ${amount.toLocaleString("zh-TW")}`;
}

// T370：從往來款列表開啟指定借出往來的結清面板。
Given(
  '{string} 正在 {string} 那筆借出的結清面板',
  async ({ world }: { world: FrontendWorld }, userName: string, counterpartyName: string) => {
    world.currentUserName = userName;
    const debts = world.debts[counterpartyName] ?? {};
    assert.ok(
      Object.keys(debts).some((key) => key.startsWith("lent:")),
      `找不到「${counterpartyName}」的借出往來，請先建立往來資料`,
    );

    const page = await world.pageFor(userName);
    await new BalancesPage(page).goto();
    await settle(page);

    const settleButtons = page.getByRole("button", { name: "收回款項" });
    await expect(settleButtons).toHaveCount(1);
    await settleButtons.click();
    await expect(page.getByRole("region", { name: "結清" })).toBeVisible();
  },
);

// T371：直接前往已建立借出往來的明細頁，並等待頁面載入完成。
Given(
  '{string} 正在 {string} 那筆借出的往來明細頁',
  async ({ world }: { world: FrontendWorld }, userName: string, counterpartyName: string) => {
    world.currentUserName = userName;
    const debt = Object.entries(world.debts[counterpartyName] ?? {})
      .find(([key]) => key.startsWith("lent:"))?.[1];
    assert.ok(debt?.id, `找不到「${counterpartyName}」的借出往來，請先建立往來資料`);

    const page = await world.pageFor(userName);
    await new BalancePage(page, debt.id).goto();
    await settle(page);
  },
);

// T372：透過代墊交易找到指定對象的往來，直接前往其明細頁並等待載入完成。
Given(
  '{string} 正在 {string} 由 {string} 產生的往來明細頁',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    counterpartyName: string,
    title: string,
  ) => {
    world.currentUserName = userName;
    const transactionRef = world.transactions[title];
    assert.ok(transactionRef?.id, `找不到「${title}」的代墊交易，請先建立付款資料`);

    const transaction = await world.api<{
      kind?: string;
      shares?: Array<{ debtId: string; counterparty: { name: string } }>;
    }>("GET", `/transactions/${transactionRef.id}`, {}, userName);
    assert.equal(transaction.status, 200,
      `讀取「${title}」交易失敗（${transaction.status}）：${JSON.stringify(transaction.body)}`);
    assert.equal(transaction.body.kind, "split_payment", `「${title}」不是代墊交易`);
    const share = transaction.body.shares?.find((item) => item.counterparty.name === counterpartyName);
    assert.ok(share?.debtId, `「${title}」沒有對象「${counterpartyName}」的代墊往來`);

    const page = await world.pageFor(userName);
    await new BalancePage(page, share.debtId).goto();
    await settle(page);
  },
);

// T373：在結清面板輸入收回金額並送出，等待結清 API 回應。
When(
  '{string} 輸入收回金額 {amount} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    world.beforeSnapshot = await world.snapshot(userName);
    const settlementPanel = page.getByRole("region", { name: "結清" });
    await expect(settlementPanel).toBeVisible();
    await settlementPanel.getByRole("textbox", { name: "收回金額", exact: true }).fill(String(amount));

    const saved = page.waitForResponse((response) =>
      response.request().method() === "POST" && /\/api\/v1\/debts\/[^/]+\/settlements$/.test(response.url()),
    );
    await settlementPanel.getByRole("button", { name: "儲存" }).click();
    await saved;
    await settle(page);
    assert.equal(world.lastApiResponse?.method, "POST", "收回金額儲存後應記錄 POST API 回應");
    assert.match(world.lastApiResponse?.url ?? "", /\/api\/v1\/debts\/[^/]+\/settlements$/);
  },
);

// T369：建立一筆手動借出往來與指定日期的收回紀錄。
Given(
  '{string} 在 {date} 借給 {string} {amount}，並在 {date} 收回 {amount}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    occurredOn: string,
    counterpartyName: string,
    originalAmount: number,
    settledOn: string,
    settledAmount: number,
  ) => {
    assert.ok(originalAmount > 0, "往來原始金額必須大於 0");
    assert.ok(settledAmount > 0 && settledAmount <= originalAmount,
      "收回金額必須大於 0 且不得超過往來原始金額");
    world.currentUserName = userName;

    const created = await world.api<{
      debtId?: string;
      direction?: string;
      originalAmount?: number;
      counterparty?: { counterpartyId?: string; name?: string };
    }>("POST", "/debts", {
      body: {
        counterparty: { newName: counterpartyName },
        direction: "lent",
        originalAmount,
        occurredOn,
      },
    }, userName);
    assert.equal(created.status, 201,
      `建立「${counterpartyName}」借出往來失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.debtId, "建立借出往來回應缺少 debtId");
    assert.equal(created.body.direction, "lent", "借出往來方向不符");
    assert.equal(created.body.originalAmount, originalAmount, "借出往來原始金額不符");

    const debtRef = { id: created.body.debtId, direction: "lent" };
    const debtsForName = world.debts[counterpartyName] ??= {};
    let key = `lent:${occurredOn}`;
    for (let suffix = 2; key in debtsForName; suffix += 1) key = `lent:${occurredOn}#${suffix}`;
    debtsForName[key] = debtRef;

    const settlement = await world.api<{ originalAmount?: number; settledAmount?: number }>(
      "POST",
      `/debts/${created.body.debtId}/settlements`,
      { body: { amount: settledAmount, settledOn } },
      userName,
    );
    assert.equal(settlement.status, 201,
      `建立「${counterpartyName}」收回紀錄失敗（${settlement.status}）：${JSON.stringify(settlement.body)}`);
    assert.equal(settlement.body.originalAmount, originalAmount, "收回後往來原始金額不符");
    assert.equal(settlement.body.settledAmount, settledAmount, "收回後往來已結清金額不符");
  },
);

// T374：從往來款列表開啟指定對象的手動借出明細，並等待明細 API 完成。
When(
  '{string} 開啟 {string} 那筆借出的往來明細頁',
  async ({ world }: { world: FrontendWorld }, userName: string, counterpartyName: string) => {
    world.currentUserName = userName;
    const debt = Object.entries(world.debts[counterpartyName] ?? {})
      .find(([key]) => key.startsWith("lent:"))?.[1];
    assert.ok(debt?.id, `找不到「${counterpartyName}」的借出往來，請先建立往來資料`);

    world.beforeSnapshot = await world.snapshot(userName);
    const page = await world.pageFor(userName);
    await new BalancesPage(page).goto();
    await settle(page);

    const escapedName = counterpartyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const debtLink = page.locator(".debt-row").filter({ hasText: "借給別人" }).getByRole("link", { name: new RegExp(`^${escapedName}`) });
    await expect(debtLink).toHaveCount(1);
    const loaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/debts/${debt.id}`
        && response.status() === 200;
    });
    await debtLink.click();
    await loaded;
    await settle(page);
  },
);

// T375：從往來款列表開啟指定代墊交易產生的往來明細，並等待明細 API 完成。
When(
  '{string} 開啟 {string} 由 {string} 產生的往來明細頁',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    counterpartyName: string,
    title: string,
  ) => {
    world.currentUserName = userName;
    const transactionRef = world.transactions[title];
    assert.ok(transactionRef?.id, `找不到「${title}」的代墊交易，請先建立付款資料`);

    const transaction = await world.api<{
      kind?: string;
      shares?: Array<{ debtId: string; counterparty: { name: string } }>;
    }>("GET", `/transactions/${transactionRef.id}`, {}, userName);
    assert.equal(transaction.status, 200,
      `讀取「${title}」交易失敗（${transaction.status}）：${JSON.stringify(transaction.body)}`);
    assert.equal(transaction.body.kind, "split_payment", `「${title}」不是代墊交易`);
    const share = transaction.body.shares?.find((item) => item.counterparty.name === counterpartyName);
    assert.ok(share?.debtId, `「${title}」沒有對象「${counterpartyName}」的代墊往來`);

    world.beforeSnapshot = await world.snapshot(userName);
    const page = await world.pageFor(userName);
    await new BalancesPage(page).goto();
    await settle(page);

    const escapedName = counterpartyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const debtLink = page.locator(".debt-row").filter({ hasText: "代墊待收" }).getByRole("link", { name: new RegExp(`^${escapedName}`) });
    await expect(debtLink).toHaveCount(1);
    const loaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/debts/${share.debtId}`
        && response.status() === 200;
    });
    await debtLink.click();
    await loaded;
    await settle(page);
  },
);

// T383：核對往來明細四項金額及 GET /debts/{id} 權威資料。
Then(
  '往來明細頁顯示原始金額 {amount}、已結清 {amount}、退款抵減 {amount}、剩餘 {amount}',
  async (
    { world }: { world: FrontendWorld },
    originalAmount: number,
    settledAmount: number,
    refundOffsetAmount: number,
    remainingAmount: number,
  ) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const page = world.page;
    const debtId = new URL(page.url()).pathname.match(/^\/balances\/([^/]+)$/)?.[1];
    assert.ok(debtId, `目前頁面不是往來明細頁：${page.url()}`);

    const response = await world.api<{
      originalAmount?: number;
      settledAmount?: number;
      refundOffsetAmount?: number;
      remainingAmount?: number;
    }>("GET", `/debts/${debtId}`, {}, world.currentUserName);
    assert.equal(response.status, 200,
      `讀取往來金額權威資料失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body.originalAmount, originalAmount, "API 原始金額不符 feature 預期");
    assert.equal(response.body.settledAmount, settledAmount, "API 已結清金額不符 feature 預期");
    assert.equal(response.body.refundOffsetAmount, refundOffsetAmount, "API 退款抵減金額不符 feature 預期");
    assert.equal(response.body.remainingAmount, remainingAmount, "API 剩餘金額不符 feature 預期");

    const figures = [
      ["原始金額", originalAmount],
      ["已結清", settledAmount],
      ["退款抵減", refundOffsetAmount],
      ["剩餘", remainingAmount],
    ] as const;
    for (const [label, amount] of figures) {
      const card = page.locator(".debt-figure").filter({ has: page.getByText(label, { exact: true }) });
      await expect(card, `往來明細應恰有一張「${label}」金額卡`).toHaveCount(1);
      await expect(card.getByText(money(amount), { exact: true }), `「${label}」畫面金額不符`).toBeVisible();
    }
  },
);

When(
  '{string} 輸入收回金額 {amount}，遇到連線失敗後再按一次儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const panel = page.getByRole("region", { name: "結清" });
    await panel.getByRole("textbox", { name: "收回金額", exact: true }).fill(String(amount));
    await panel.getByRole("button", { name: "儲存" }).click();
    await expect(panel.getByText("連線失敗，這筆可能還沒存。內容都還在，再按一次儲存不會重複記帳。", { exact: true })).toBeVisible();
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/settlements$/.test(response.url()));
    await panel.getByRole("button", { name: "儲存" }).click();
    assert.equal((await saved).status(), 201, "重按儲存應成功");
    await settle(page);
  },
);

Then(
  '{string} 那筆借出已結清 {amount}、剩餘 {amount}',
  async ({ world }: { world: FrontendWorld }, name: string, settled: number, remaining: number) => {
    const board = await world.api<{ receivable?: { items?: Array<{ counterparty?: { name?: string }; settledAmount?: number; remainingAmount?: number }> } }>("GET", "/debts", {}, world.currentUserName!);
    assert.equal(board.status, 200, "讀取往來失敗");
    const item = (board.body.receivable?.items ?? []).find((candidate) => candidate.counterparty?.name === name);
    assert.ok(item, `找不到「${name}」的借出`);
    assert.equal(item.settledAmount, settled, "已結清金額不符");
    assert.equal(item.remainingAmount, remaining, "剩餘金額不符");
  },
);

// 2026-11-05 往來款頁改版補上的情境。
const rowOf = (world: FrontendWorld, name: string) => world.page.locator(".debt-row").filter({ hasText: name });
const currentDebtId = (world: FrontendWorld) => {
  const debtId = new URL(world.page.url()).pathname.match(/^\/balances\/([^/]+)$/)?.[1];
  assert.ok(debtId, `目前頁面不是往來明細頁：${world.page.url()}`);
  return debtId;
};
const thisMonthDay = async (world: FrontendWorld, day: number) => {
  const month = await world.page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date()).slice(0, 7));
  return `${month}-${String(day).padStart(2, "0")}`;
};

Then(
  '{string} 那一列提供 {string}，沒有 {string}',
  async ({ world }: { world: FrontendWorld }, name: string, expected: string, absent: string) => {
    await world.page.getByRole("radiogroup", { name: "往來款類型" }).getByText("待歸還", { exact: true }).click();
    const row = rowOf(world, name);
    await expect(row.getByRole("button", { name: expected, exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: absent, exact: true })).toHaveCount(0);
  },
);

When(
  '{string} 輸入收回金額 {amount}、日期選本月 {int} 日並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, amount: number, day: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const panel = page.getByRole("region", { name: "結清" });
    await panel.getByRole("textbox", { name: "收回金額", exact: true }).fill(String(amount));
    await panel.getByRole("button", { name: /^日期/ }).click();
    await page.locator(".mantine-Popover-dropdown button:not([data-outside])").filter({ hasText: new RegExp(`^${day}$`) }).click();
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/settlements$/.test(response.url()));
    await panel.getByRole("button", { name: "儲存" }).click();
    assert.equal((await saved).status(), 201, "結清應成功");
    await settle(page);
  },
);

Then(
  '{string} 那筆借出的結清日期是本月 {int} 日',
  async ({ world }: { world: FrontendWorld }, name: string, day: number) => {
    const board = await world.api<{ receivable?: { items?: Array<{ counterparty: { name: string }; settlements: Array<{ settledOn: string }> }> } }>("GET", "/debts", {}, world.currentUserName!);
    const item = board.body.receivable?.items?.find((candidate) => candidate.counterparty.name === name);
    assert.ok(item, `找不到「${name}」的借出`);
    assert.deepEqual(item.settlements.map((settlement) => settlement.settledOn), [await thisMonthDay(world, day)]);
  },
);

When(
  '{string} 把原始金額改成 {amount} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.getByRole("button", { name: "修改", exact: true }).click();
    const form = page.getByRole("form", { name: "修改往來款" });
    await form.getByRole("textbox", { name: "原始金額" }).fill(String(amount));
    const saved = page.waitForResponse((response) => response.request().method() === "PATCH");
    await form.getByRole("button", { name: "儲存" }).click();
    assert.equal((await saved).status(), 200, "修改往來應成功");
    await settle(page);
  },
);

When(
  '{string} 把 {date} 的結清金額改成 {amount}',
  async ({ world }: { world: FrontendWorld }, userName: string, settledOn: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const row = page.locator(".settlement-history > li").filter({ hasText: shortDate(settledOn) });
    await row.getByRole("button", { name: /^修改/ }).click();
    await row.getByRole("textbox", { name: "收回金額" }).fill(String(amount));
    const saved = page.waitForResponse((response) => response.request().method() === "PATCH");
    await row.getByRole("button", { name: "儲存" }).click();
    assert.equal((await saved).status(), 200, "修改結清應成功");
    await settle(page);
  },
);

When(
  '{string} 刪除 {date} 的結清紀錄並確認',
  async ({ world }: { world: FrontendWorld }, userName: string, settledOn: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.locator(".settlement-history > li").filter({ hasText: shortDate(settledOn) }).getByRole("button", { name: /^刪除/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("這筆金額會加回剩餘", { exact: false })).toBeVisible();
    const removed = page.waitForResponse((response) => response.request().method() === "DELETE");
    await dialog.getByRole("button", { name: "確認刪除", exact: true }).click();
    assert.equal((await removed).status(), 200, "刪除結清應成功");
    await settle(page);
  },
);

When(
  '{string} 刪除這筆往來並確認',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    currentDebtId(world);
    await page.getByRole("button", { name: "刪除", exact: true }).click();
    const removed = page.waitForResponse((response) => response.request().method() === "DELETE");
    await page.getByRole("dialog").getByRole("button", { name: "確認刪除", exact: true }).click();
    assert.equal((await removed).status(), 204, "刪除往來應成功");
    await page.waitForURL((url) => url.pathname === "/balances");
    await settle(page);
  },
);

Then(
  '畫面回到往來款頁，帳上沒有 {string} 的往來',
  async ({ world }: { world: FrontendWorld }, name: string) => {
    assert.equal(new URL(world.page.url()).pathname, "/balances");
    await expect(rowOf(world, name)).toHaveCount(0);
    const board = await world.api<{ receivable?: { items?: Array<{ counterparty: { name: string } }> } }>("GET", "/debts", {}, world.currentUserName!);
    assert.equal(board.body.receivable?.items?.filter((item) => item.counterparty.name === name).length, 0, "帳上仍有這筆往來");
  },
);

async function lendFromBalances(world: FrontendWorld, userName: string, name: string, amount: number, separate: boolean) {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await new BalancesPage(page).goto();
  await settle(page);
  await page.getByRole("button", { name: "新增往來款", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "記一筆" });
  await expect(sheet.getByRole("tab", { name: "借款", exact: true })).toHaveAttribute("aria-selected", "true");
  await sheet.getByLabel("對象").fill(name);
  await sheet.getByRole("textbox", { name: "金額（元）" }).fill(String(amount));
  await expect(sheet.getByText(`會記到現有的「${name}」。`, { exact: false })).toBeVisible();
  if (separate) await sheet.getByRole("button", { name: "是另一位同名的人", exact: true }).click();
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/debts");
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  assert.equal((await saved).status(), 201, "新增往來應成功");
  await settle(page);
}

When(
  '{string} 從往來款頁新增借給現有 {string} 的 {amount}',
  async ({ world }: { world: FrontendWorld }, userName: string, name: string, amount: number) => lendFromBalances(world, userName, name, amount, false),
);

When(
  '{string} 從往來款頁新增借給另一位同名 {string} 的 {amount}',
  async ({ world }: { world: FrontendWorld }, userName: string, name: string, amount: number) => lendFromBalances(world, userName, name, amount, true),
);

Then(
  '帳上有 {int} 位 {string}，共 {int} 筆往來',
  async ({ world }: { world: FrontendWorld }, people: number, name: string, debts: number) => {
    const list = await world.api<{ items?: Array<{ name: string; sameNameIndex: number }> }>("GET", "/counterparties", {}, world.currentUserName!);
    assert.deepEqual(list.body.items?.filter((item) => item.name === name).map((item) => item.sameNameIndex), Array.from({ length: people }, (_, index) => index + 1), "對象人數或序號不符");
    const board = await world.api<{ receivable?: { items?: Array<{ counterparty: { name: string } }> } }>("GET", "/debts", {}, world.currentUserName!);
    assert.equal(board.body.receivable?.items?.filter((item) => item.counterparty.name === name).length, debts, "往來筆數不符");
  },
);

Then('往來款頁沒有 {string}', async ({ world }: { world: FrontendWorld }, label: string) => {
  await expect(world.page.locator(".debt-row").first()).toBeVisible();
  await expect(rowOf(world, label)).toHaveCount(0);
});

Then('往來款頁有 {string}', async ({ world }: { world: FrontendWorld }, label: string) => {
  await expect(rowOf(world, label)).toHaveCount(1);
});

// 開發模式的 StrictMode 會請求兩次，所以持續失敗到按下重新載入為止，不能只攔一次。
let debtLoadsFail = false;
Given('下一次載入往來款會失敗', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName!);
  debtLoadsFail = true;
  await page.route((url) => url.pathname === "/api/v1/debts", (route) => (debtLoadsFail ? route.abort() : route.fallback()));
});

Then('畫面說明目前無法載入往來款，且不顯示沒有待收回', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.getByText("目前無法載入往來款。", { exact: false })).toBeVisible();
  await expect(page.getByText("沒有待收回的款項", { exact: true })).toHaveCount(0);
});

Then(
  '重新載入後 {string} 那一列顯示剩餘 {amount}',
  async ({ world }: { world: FrontendWorld }, name: string, amount: number) => {
    debtLoadsFail = false;
    await world.page.getByRole("button", { name: "重新載入", exact: true }).click();
    await expect(rowOf(world, name).getByText(money(amount), { exact: true })).toBeVisible();
    await expect(world.page.getByText("目前無法載入往來款。", { exact: false })).toHaveCount(0);
  },
);

When('{string} 從總覽點選待歸還', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.goto("/overview");
  await settle(page);
  await page.locator('a[href="/balances?side=payable"]').click();
  await page.waitForURL((url) => url.pathname === "/balances");
  await settle(page);
});

Then(
  '往來款頁選在 {string}，列表只有 {string}',
  async ({ world }: { world: FrontendWorld }, tab: string, name: string) => {
    await expect(world.page.getByRole("radio", { name: tab, exact: true })).toBeChecked();
    await expect(rowOf(world, name)).toHaveCount(1);
    await expect(world.page.locator(".debt-row")).toHaveCount(1);
  },
);

Then(
  '往來款列表只有 {string}，並提供 {string}',
  async ({ world }: { world: FrontendWorld }, name: string, toggle: string) => {
    await expect(rowOf(world, name)).toHaveCount(1);
    await expect(world.page.locator(".debt-row")).toHaveCount(1);
    await world.page.getByRole("button", { name: toggle, exact: true }).click();
    await expect(world.page.locator(".debt-row")).toHaveCount(2);
  },
);
