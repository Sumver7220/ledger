// 權威 DSL：specs/truth/features/frontend/帳單對帳/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { DataTable } from "@cucumber/cucumber";
import { expect } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { buildCsv } from "../../shared/files/csv";
import { writeTempFile } from "../../shared/files/temp";
import { ReconcilePage } from "../pages";
import { shortDate } from "@/lib/format";
import { selectMantineOption } from "../support/mantine-controls";
import { categoryFromPath, categoryIdOf } from "../support/categories";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

// T430 `"{使用者}" 選擇付款來源 "{付款來源}" 並上傳這份帳單`
// 選擇付款來源並上傳 CSV fixture，等待建立批次及預覽就緒。
When(
  '{string} 選擇付款來源 {string} 並上傳這份帳單',
  async ({ world }: { world: FrontendWorld }, userName: string, paymentSource: string) => {
    assert.ok(world.csvFile, "請先以 CSV fixture 建立帳單檔");
    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);
    const page = await world.pageFor(userName);
    const reconcilePage = new ReconcilePage(page);

    await selectMantineOption(page, page.getByLabel("付款來源", { exact: true }), paymentSource);
    await page.locator('input[type="file"]').setInputFiles(world.csvFile);
    const uploadResponsePromise = page.waitForResponse((response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/v1/statement-imports",
    );
    await page.getByRole("button", { name: "上傳並預覽", exact: true }).click();
    const response = await uploadResponsePromise;
    assert.equal(response.status(), 201, `上傳帳單失敗（${response.status()}）`);
    const body = await response.json() as { batchId?: string; status?: string; rows?: Array<{ status: string }> };
    assert.ok(body.batchId, "帳單上傳回應缺少 batchId");
    world.imports["帳單預覽"] = { id: body.batchId };
    if (body.rows?.length && body.rows.every((row) => row.status === "duplicate")) {
      await expect(reconcilePage.rows).toBeVisible();
    } else {
      await expect(page.getByRole("button", { name: "確認匯入", exact: true })).toBeVisible();
    }
  },
);

// T432 `預覽顯示欄位 "{欄位}"、筆數 {筆數}、日期範圍 "{日期範圍}"、付款來源 "{付款來源}"`
// 核對預覽欄位與摘要，並以帳單 API、交易快照驗證預覽狀態且沒有新增交易。
Then(
  '預覽顯示欄位 {string}、筆數 {int}、日期範圍 {string}、付款來源 {string}',
  async (
    { world }: { world: FrontendWorld },
    columns: string,
    expectedRowCount: number,
    dateRange: string,
    paymentSourceName: string,
  ) => {
    const page = world.page;
    const batchId = world.imports["帳單預覽"]?.id;
    assert.ok(batchId, "找不到預覽中的帳單 batchId");

    await expect(page.getByText(columns, { exact: true })).toBeVisible();
    await expect(page.getByText(String(expectedRowCount), { exact: true })).toBeVisible();
    const [rangeFrom, rangeTo] = dateRange.split(" 至 ");
    await expect(page.getByText(`${shortDate(rangeFrom!)}至 ${shortDate(rangeTo!)}`, { exact: true })).toBeVisible();
    await expect(page.getByText(paymentSourceName, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "確認匯入", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "取消", exact: true })).toBeVisible();

    const [expectedDateFrom, expectedDateTo] = dateRange.split(" 至 ");
    assert.ok(expectedDateFrom && expectedDateTo, `日期範圍格式錯誤：「${dateRange}」`);
    const preview = await world.api<{
      status?: string;
      paymentSource?: { name?: string };
      rowCount?: number;
      dateFrom?: string | null;
      dateTo?: string | null;
      detectedColumns?: string[];
    }>("GET", `/statement-imports/${batchId}`);
    assert.equal(preview.status, 200, `讀取帳單預覽失敗（${preview.status}）`);
    assert.equal(preview.body.status, "previewing", "帳單批次應仍在預覽狀態");
    assert.equal(preview.body.paymentSource?.name, paymentSourceName, "預覽付款來源與指定來源不同");
    assert.equal(preview.body.rowCount, expectedRowCount, "預覽筆數與指定筆數不同");
    assert.equal(preview.body.dateFrom, expectedDateFrom, "預覽起始日期不符");
    assert.equal(preview.body.dateTo, expectedDateTo, "預覽結束日期不符");
    assert.deepEqual(preview.body.detectedColumns, columns.split("、"), "預覽偵測欄位不符");

    assert.ok(world.beforeSnapshot, "找不到上傳前帳本快照");
    const afterSnapshot = await world.snapshot(world.currentUserName);
    assert.deepEqual(
      afterSnapshot.transactions ?? [],
      world.beforeSnapshot.transactions ?? [],
      "預覽帳單不應新增交易",
    );
  },
);

// 使用者核准的帳單前置條件：確保指定信用卡來源可供本 feature 各 scenario 選取。
Given(
  '{string} 有付款來源 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, sourceName: string) => {
    const settings = await world.api<{
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>('GET', '/settings', {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」付款來源失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    const existing = settings.body.paymentSources?.find((item) =>
      item.name === sourceName && !item.archived,
    );
    if (existing) return;

    const created = await world.api<{ paymentSourceId?: string }>('POST', '/payment-sources', {
      body: { name: sourceName, sourceType: 'credit_card' },
    }, userName);
    assert.equal(created.status, 201,
      `建立付款來源「${sourceName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.paymentSourceId,
      `建立付款來源「${sourceName}」的回應缺少 paymentSourceId`);
  },
);

// T425 `"{付款來源}" 的 {月份}帳單 CSV 內容如下：`
// 依表頭與列內容產生合成 CSV 暫存檔，留給同一 scenario 的上傳步驟使用。
Given(
  '{string} 的 {month}帳單 CSV 內容如下：',
  async ({ world }: { world: FrontendWorld }, paymentSource: string, month: string, table: DataTable) => {
    const [header, ...rows] = table.raw();
    assert.ok(header?.length, "帳單 CSV DataTable 必須包含欄名");
    assert.ok(rows.length > 0, "帳單 CSV DataTable 至少需有一筆資料");
    assert.ok(rows.every((row) => row.length === header.length), "帳單 CSV 每列欄數必須與表頭一致");

    const csv = buildCsv(header, rows);
    const safePaymentSource = paymentSource.replace(/[^\p{L}\p{N}-]/gu, "_");
    const safeMonth = month.replace(/[^\d-]/g, "-");
    world.csvFile = writeTempFile(`statement-${safePaymentSource}-${safeMonth}.csv`, csv);
  },
);

// T427 `"{使用者}" 正在這份帳單的預覽，摘要欄位已對應為 "{欄位}"`
// 開啟帳單頁、以上傳 fixture 建立預覽，再將摘要欄位指定為對應欄並等待重算完成。
Given(
  '{string} 正在這份帳單的預覽，摘要欄位已對應為 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, summaryColumn: string) => {
    assert.ok(world.csvFile, "請先以 CSV fixture 建立帳單檔");
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const reconcilePage = new ReconcilePage(page);
    await reconcilePage.goto();
    await settle(page);

    await selectMantineOption(page, page.getByLabel("付款來源", { exact: true }), "主要信用卡");
    await page.locator('input[type="file"]').setInputFiles(world.csvFile);

    const uploadResponsePromise = page.waitForResponse((response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/v1/statement-imports",
    );
    await page.getByRole("button", { name: "上傳並預覽", exact: true }).click();
    const uploadResponse = await uploadResponsePromise;
    assert.equal(uploadResponse.status(), 201, `上傳帳單失敗（${uploadResponse.status()}）`);
    const uploaded = await uploadResponse.json() as { batchId?: string };
    assert.ok(uploaded.batchId, "帳單上傳回應缺少 batchId");
    world.imports["帳單預覽"] = { id: uploaded.batchId };

    const summaryMapping = page.getByLabel("摘要", { exact: true }).first();
    if (await summaryMapping.inputValue() !== summaryColumn) {
      const mappingResponsePromise = page.waitForResponse((response) =>
        response.request().method() === "PUT" &&
        new URL(response.url()).pathname === `/api/v1/statement-imports/${uploaded.batchId}/column-mapping`,
      );
      await selectMantineOption(page, summaryMapping, summaryColumn);
      const mappingResponse = await mappingResponsePromise;
      assert.equal(mappingResponse.status(), 200, `更新摘要欄位失敗（${mappingResponse.status()}）`);
    }
    await expect(page.getByRole("button", { name: "確認匯入", exact: true })).toBeVisible();
  },
);

// T426 `"{使用者}" 已記下 {日期} 用 "{付款來源}" 付款合計 {金額} 的代墊付款 "{項目}"`
// 以指定付款來源建立代墊付款；預設本人分攤 200 元，其餘由「小明」分攤。
Given(
  '{string} 已記下 {date} 用 {string} 付款合計 {amount} 的代墊付款 {string}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    transactionDate: string,
    paymentSourceName: string,
    paymentTotal: number,
    title: string,
  ) => {
    const selfShare = 200;
    const counterpartyShare = paymentTotal - selfShare;
    assert.ok(Number.isSafeInteger(paymentTotal) && counterpartyShare > 0,
      `付款合計必須大於預設本人分攤 200 元，實際為 ${paymentTotal}`);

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
      const createdCategory = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "餐飲", kind: "expense" },
      }, userName);
      assert.equal(createdCategory.status, 201,
        `建立支出分類「餐飲」失敗（${createdCategory.status}）：${JSON.stringify(createdCategory.body)}`);
      assert.ok(createdCategory.body.categoryId, "建立支出分類「餐飲」的回應缺少 categoryId");
      category = { categoryId: createdCategory.body.categoryId, name: "餐飲", kind: "expense", archived: false };
    }

    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === paymentSourceName && !item.archived,
    );
    if (!paymentSource) {
      const sourceType = paymentSourceName === "現金" ? "cash" : "credit_card";
      const createdSource = await world.api<{
        paymentSourceId?: string;
        name?: string;
        sourceType?: string;
      }>("POST", "/payment-sources", {
        body: { name: paymentSourceName, sourceType },
      }, userName);
      assert.equal(createdSource.status, 201,
        `建立付款來源「${paymentSourceName}」失敗（${createdSource.status}）：${JSON.stringify(createdSource.body)}`);
      assert.ok(createdSource.body.paymentSourceId,
        `建立付款來源「${paymentSourceName}」的回應缺少 paymentSourceId`);
      paymentSource = {
        paymentSourceId: createdSource.body.paymentSourceId,
        name: createdSource.body.name ?? paymentSourceName,
        sourceType: createdSource.body.sourceType ?? sourceType,
        archived: false,
      };
    }

    const counterparties = await world.api<{
      items?: Array<{ counterpartyId: string; name: string }>;
    }>("GET", "/counterparties", {}, userName);
    assert.equal(counterparties.status, 200,
      `讀取往來對象失敗（${counterparties.status}）：${JSON.stringify(counterparties.body)}`);
    const existingCounterparty = counterparties.body.items?.find((item) => item.name === "小明");

    const created = await world.api<{
      transactionId?: string;
      kind?: string;
      title?: string;
      transactionDate?: string;
      selfShare?: number;
      paymentTotal?: number;
      shares?: Array<{ debtId: string; counterparty: { counterpartyId: string; name: string }; amount: number }>;
    }>("POST", "/split-payments", {
      body: {
        paymentTotal,
        selfShare,
        shares: [{ counterparty: existingCounterparty
          ? { counterpartyId: existingCounterparty.counterpartyId }
          : { newName: "小明" }, amount: counterpartyShare }],
        title,
        transactionDate,
        categoryId: category.categoryId,
        paymentMethod: paymentSource.sourceType === "cash"
          ? "cash"
          : paymentSource.sourceType === "credit_card" ? "credit_card" : "other",
        paymentSourceId: paymentSource.paymentSourceId,
      },
    }, userName);
    assert.equal(created.status, 201,
      `建立代墊付款「${title}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.transactionId, `建立代墊付款「${title}」的回應缺少 transactionId`);
    assert.equal(created.body.kind, "split_payment");
    assert.equal(created.body.transactionDate, transactionDate);
    assert.equal(created.body.title, title);
    assert.equal(created.body.selfShare, selfShare);
    assert.equal(created.body.paymentTotal, paymentTotal);
    assert.equal(created.body.shares?.length, 1);
    assert.equal(created.body.shares?.[0]?.amount, counterpartyShare);
    assert.equal(created.body.shares?.[0]?.counterparty.name, "小明");

    const stored = await world.api<{ version?: number }>("GET", `/transactions/${created.body.transactionId}`, {}, userName);
    assert.equal(stored.status, 200,
      `重新讀取代墊付款「${title}」失敗（${stored.status}）：${JSON.stringify(stored.body)}`);

    world.currentUserName = userName;
    world.transactions[title] = { id: created.body.transactionId, version: stored.body.version };
    world.debts[title] ??= {};
    const share = created.body.shares?.[0];
    if (share) world.debts[title]![share.counterparty.name] = { id: share.debtId };
  },
);

// T429 `"{使用者}" 已確認匯入這份帳單，並把 "{補記列}" 補記、忽略 "{忽略列}"`
// 以帳單 fixture 建立批次、確認後補記一列並忽略一列，保存前次批次供重複匯入斷言使用。
Given(
  '{string} 已確認匯入這份帳單，並把 {string} 補記、忽略 {string}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    backfillDescription: string,
    ignoredDescription: string,
  ) => {
    assert.ok(world.csvFile, "請先以 CSV fixture 建立帳單檔");
    const sourceName = "主要信用卡";
    const settings = await world.api<{
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === sourceName && !item.archived,
    );
    if (!paymentSource) {
      const createdSource = await world.api<{ paymentSourceId?: string }>("POST", "/payment-sources", {
        body: { name: sourceName, sourceType: "credit_card" },
      }, userName);
      assert.equal(createdSource.status, 201,
        `建立付款來源「${sourceName}」失敗（${createdSource.status}）：${JSON.stringify(createdSource.body)}`);
      assert.ok(createdSource.body.paymentSourceId,
        `建立付款來源「${sourceName}」回應缺少 paymentSourceId`);
      paymentSource = { paymentSourceId: createdSource.body.paymentSourceId, name: sourceName, archived: false };
    }
    let category = settings.body.categories?.find((item) =>
      item.name === "書籍" && item.kind === "expense" && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: "書籍", kind: "expense" },
      }, userName);
      assert.equal(created.status, 201,
        `建立支出分類「書籍」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, "建立支出分類「書籍」的回應缺少 categoryId");
      category = { categoryId: created.body.categoryId, name: "書籍", kind: "expense", archived: false };
    }

    const form = new FormData();
    form.set("paymentSourceId", paymentSource.paymentSourceId);
    form.set("columnMapping", JSON.stringify({ date: "交易日", amount: "消費金額", description: "商店" }));
    form.set("file", new Blob([await readFile(world.csvFile, "utf8")], { type: "text/csv" }), `${sourceName}-帳單.csv`);
    const uploaded = await world.api<{ batchId?: string; version?: number }>("POST", "/statement-imports", {
      rawBody: form,
    }, userName);
    assert.equal(uploaded.status, 201,
      `上傳「${sourceName}」帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    assert.ok(uploaded.body.batchId, "上傳帳單回應缺少 batchId");
    const batchId = uploaded.body.batchId;

    const confirmed = await world.api<{ status?: string; rows?: Array<{ rowId: string; description: string; status: string }> }>(
      "POST", `/statement-imports/${batchId}/confirm`, {}, userName,
    );
    assert.equal(confirmed.status, 200,
      `確認「${sourceName}」帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);
    const confirmedBatch = await world.api<{
      status?: string;
      rows?: Array<{ rowId: string; description: string; status: string; transactionId?: string | null }>;
    }>("GET", `/statement-imports/${batchId}`, {}, userName);
    assert.equal(confirmedBatch.status, 200, "重新讀取已確認帳單失敗");
    assert.equal(confirmedBatch.body.status, "confirmed", "帳單批次應為 confirmed");
    const rows = confirmedBatch.body.rows ?? [];
    const backfillRow = rows.find((row) => row.description === backfillDescription);
    const ignoreRow = rows.find((row) => row.description === ignoredDescription);
    assert.ok(backfillRow, `已確認帳單中找不到「${backfillDescription}」列`);
    assert.ok(ignoreRow, `已確認帳單中找不到「${ignoredDescription}」列`);

    const backfilled = await world.api<{ transaction?: { transactionId?: string }; row?: { transactionId?: string } }>(
      "POST", `/statement-imports/${batchId}/rows/${backfillRow.rowId}/backfill`, {
        body: { categoryId: category.categoryId, title: backfillDescription },
      }, userName,
    );
    assert.equal(backfilled.status, 201,
      `補記帳單列「${backfillDescription}」失敗（${backfilled.status}）：${JSON.stringify(backfilled.body)}`);

    const ignored = await world.api("POST", `/statement-imports/${batchId}/rows/${ignoreRow.rowId}/ignore`, {}, userName);
    assert.equal(ignored.status, 200,
      `忽略帳單列「${ignoredDescription}」失敗（${ignored.status}）：${JSON.stringify(ignored.body)}`);

    const reread = await world.api<{
      status?: string;
      rows?: Array<{ rowId: string; description: string; status: string; transactionId?: string | null }>;
    }>("GET", `/statement-imports/${batchId}`, {}, userName);
    assert.equal(reread.status, 200, "重新讀取處理後帳單失敗");
    assert.equal(reread.body.status, "confirmed");
    const finalRows = reread.body.rows ?? [];
    const finalBackfill = finalRows.find((row) => row.description === backfillDescription);
    const finalIgnore = finalRows.find((row) => row.description === ignoredDescription);
    assert.equal(finalBackfill?.status, "backfilled", `「${backfillDescription}」應為 backfilled`);
    assert.equal(finalIgnore?.status, "ignored", `「${ignoredDescription}」應為 ignored`);

    world.currentUserName = userName;
    world.imports["先前帳單"] = { id: batchId };
    world.imports[`帳單列:${backfillDescription}`] = { id: finalBackfill!.rowId, batchId, status: "backfilled" };
    world.imports[`帳單列:${ignoredDescription}`] = { id: finalIgnore!.rowId, batchId, status: "ignored" };
    const transactionId = backfilled.body.transaction?.transactionId ?? backfilled.body.row?.transactionId;
    if (transactionId) world.transactions[backfillDescription] = { id: transactionId };
  },
);

// T428 `"{使用者}" 正在這份帳單已確認的逐列處理區`
// 以 API 上傳並確認預設摘要欄為「商店」的帳單，再開啟該批次的逐列處理區。
Given(
  '{string} 正在這份帳單已確認的逐列處理區',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    assert.ok(world.csvFile, "請先以 CSV fixture 建立帳單檔");
    world.currentUserName = userName;

    const settings = await world.api<{
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取「${userName}」帳本設定失敗（${settings.status}）`);
    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === "主要信用卡" && !item.archived,
    );
    if (!paymentSource) {
      const created = await world.api<{ paymentSourceId?: string }>("POST", "/payment-sources", {
        body: { name: "主要信用卡", sourceType: "credit_card" },
      }, userName);
      assert.equal(created.status, 201,
        `建立付款來源「主要信用卡」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.paymentSourceId, "建立付款來源「主要信用卡」的回應缺少 paymentSourceId");
      paymentSource = { paymentSourceId: created.body.paymentSourceId, name: "主要信用卡", archived: false };
    }

    const form = new FormData();
    form.set("paymentSourceId", paymentSource.paymentSourceId);
    form.set("columnMapping", JSON.stringify({ date: "交易日", amount: "消費金額", description: "商店" }));
    form.set("file", new Blob([await readFile(world.csvFile)], { type: "text/csv" }), "主要信用卡-帳單.csv");
    const uploaded = await world.api<{ batchId?: string }>("POST", "/statement-imports", {
      rawBody: form,
    }, userName);
    assert.equal(uploaded.status, 201,
      `上傳帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    assert.ok(uploaded.body.batchId, "上傳帳單回應缺少 batchId");

    const confirmed = await world.api("POST", `/statement-imports/${uploaded.body.batchId}/confirm`, {}, userName);
    assert.equal(confirmed.status, 200,
      `確認帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);
    const reread = await world.api<{ status?: string }>(
      "GET", `/statement-imports/${uploaded.body.batchId}`, {}, userName,
    );
    assert.equal(reread.status, 200, "重新讀取已確認帳單失敗");
    assert.equal(reread.body.status, "confirmed", "帳單批次應已確認");
    world.imports["已確認帳單"] = { id: uploaded.body.batchId };

    const page = await world.pageFor(userName);
    const reconcilePage = new ReconcilePage(page);
    const batchRead = page.waitForResponse((response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === `/api/v1/statement-imports/${uploaded.body.batchId}`,
    );
    await reconcilePage.gotoBatch(uploaded.body.batchId);
    const browserBatchResponse = await batchRead;
    assert.equal(browserBatchResponse.status(), 200, "畫面載入已確認帳單失敗");
    const browserBatch = await browserBatchResponse.json() as { status?: string };
    assert.equal(browserBatch.status, "confirmed", "畫面應載入已確認帳單");
    await settle(page);
    await expect(reconcilePage.rows).toBeVisible();
  },
);

// T431 `"{使用者}" 把 "{摘要}" 這一列補記為分類 "{分類}"`
// 在指定摘要列開啟補記面板、選分類並確認，等待 POST 與該列的已補記狀態。
When(
  '{string} 把 {string} 這一列補記為分類 {string}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    summary: string,
    categoryName: string,
  ) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const reconcilePage = new ReconcilePage(page);
    const row = reconcilePage.row(summary);
    await expect(row).toHaveCount(1);
    await expect(row.locator('.title')).toHaveText(summary);
    await row.getByRole('button', { name: '補記', exact: true }).click();

    const panel = page.getByRole('region', { name: '處理帳單列', exact: true });
    await expect(panel).toBeVisible();
    await panel.getByRole('radiogroup', { name: '分類', exact: true }).getByRole('radio', { name: categoryName, exact: true }).click();

    const backfillResponsePromise = page.waitForResponse((response) =>
      response.request().method() === 'POST' &&
      /^\/api\/v1\/statement-imports\/[^/]+\/rows\/[^/]+\/backfill$/.test(new URL(response.url()).pathname),
    );
    await panel.locator('.statement-backfill').getByRole('button', { name: '補記', exact: true }).click();
    const backfillResponse = await backfillResponsePromise;
    assert.equal(backfillResponse.status(), 201,
      `補記「${summary}」失敗（${backfillResponse.status()}）`);

    const [, batchId, rowId] = new URL(backfillResponse.url()).pathname.match(
      /^\/api\/v1\/statement-imports\/([^/]+)\/rows\/([^/]+)\/backfill$/,
    ) ?? [];
    assert.ok(batchId && rowId, '補記請求 URL 缺少 batchId 或 rowId');

    await expect(row.getByText('已補記', { exact: true })).toBeVisible();
    const stored = await world.api<{
      rows?: Array<{ rowId: string; description: string; status: string; transactionId?: string | null }>;
    }>('GET', `/statement-imports/${batchId}`, {}, userName);
    assert.equal(stored.status, 200, `重新讀取「${summary}」帳單列失敗（${stored.status}）`);
    const storedRow = stored.body.rows?.find((item) => item.rowId === rowId);
    assert.equal(storedRow?.description, summary, `補記列摘要應為「${summary}」`);
    assert.equal(storedRow?.status, 'backfilled', `「${summary}」帳單列應為 backfilled`);
    assert.ok(storedRow?.transactionId, `「${summary}」補記後應連到新增的交易`);
  },
);

// T434 `"{摘要}" 這一列顯示 "{狀態}"，且不再提供 "{動作}"`
// 核對該列畫面狀態與動作，並以匯入批次狀態及帳本快照驗證補記結果。
Then(
  '{string} 這一列顯示 {string}，且不再提供 {string}',
  async (
    { world }: { world: FrontendWorld },
    summary: string,
    status: string,
    action: string,
  ) => {
    const batchId = world.imports['已確認帳單']?.id;
    assert.ok(batchId, '找不到已確認的帳單批次');

    const batch = await world.api<{
      rows?: Array<{ rowId: string; description: string; status: string; transactionId?: string | null }>;
    }>('GET', `/statement-imports/${batchId}`);
    assert.equal(batch.status, 200, `重新讀取帳單批次失敗（${batch.status}）：${JSON.stringify(batch.body)}`);
    const batchRow = batch.body.rows?.find((row) => row.description === summary);
    assert.ok(batchRow, `帳單批次找不到「${summary}」列`);
    assert.equal(batchRow.status, 'backfilled', `「${summary}」列應為 backfilled`);
    assert.ok(batchRow.transactionId, `「${summary}」列應連到新增交易`);

    const snapshot = await world.snapshot(world.currentUserName);
    const matchingTransactions = (snapshot.transactions ?? []).filter((item) => {
      const transaction = item as { title?: string };
      return transaction.title === summary;
    });
    assert.equal(matchingTransactions.length, 1, `帳上「${summary}」交易應恰有一筆`);
    assert.equal(
      (matchingTransactions[0] as { transaction_id?: string; transactionId?: string }).transaction_id ??
        (matchingTransactions[0] as { transactionId?: string }).transactionId,
      batchRow.transactionId,
      `「${summary}」帳單列應指向該筆交易`,
    );

    const reconcilePage = new ReconcilePage(world.page);
    const row = reconcilePage.row(summary);
    await expect(row).toHaveCount(1);
    await expect(row.locator('.title')).toHaveText(summary);
    await expect(row.getByText(status, { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: action, exact: true })).toHaveCount(0);
  },
);

// T433 `逐列處理區顯示：`
// 逐列核對畫面判定與可用按鈕，並以 GET /statement-imports/{batchId} 驗證權威列狀態。
Then(
  '逐列處理區顯示：',
  async ({ world }: { world: FrontendWorld }, table: DataTable) => {
    const batchId = world.imports['帳單預覽']?.id ?? world.imports['已確認帳單']?.id;
    assert.ok(batchId, '找不到目前的帳單批次 ID');

    const expectedRows = table.hashes().map((row, index) => {
      const description = row['商店']?.trim();
      const verdict = row['判定']?.trim();
      const availableActions = row['可用動作']?.trim();
      assert.ok(description && verdict && availableActions, `第 ${index + 1} 列缺少商店、判定或可用動作`);
      const status = verdict.startsWith('疑似相符')
        ? 'suspected_match'
        : verdict === '待處理'
          ? 'pending'
          : verdict.startsWith('無法處理：')
            ? 'unprocessable'
            : verdict === '退款待處理'
              ? 'refund_pending'
              : undefined;
      assert.ok(status, `不支援的帳單判定「${verdict}」`);
      return {
        description,
        verdict,
        status,
        actions: availableActions === '無' ? [] : availableActions.split('、').map((item) => item.trim()),
      };
    });
    assert.ok(expectedRows.length > 0, '逐列處理區 DataTable 至少要有一列');
    assert.equal(new Set(expectedRows.map((row) => row.description)).size, expectedRows.length,
      '逐列處理區 DataTable 不可包含重複商店');

    const response = await world.api<{
      status?: string;
      rows?: Array<{ rowId: string; description: string; status: string }>;
    }>('GET', `/statement-imports/${batchId}`);
    assert.equal(response.status, 200,
      `重新讀取帳單列失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body.status, 'confirmed', '帳單批次應已確認');
    const actualRows = response.body.rows ?? [];
    assert.equal(actualRows.length, expectedRows.length, '帳單 API 列數與 DataTable 不一致');

    const reconcilePage = new ReconcilePage(world.page);
    const region = reconcilePage.rows;
    await expect(region).toBeVisible();
    for (const expected of expectedRows) {
      const apiRow = actualRows.find((item) => item.description === expected.description);
      assert.ok(apiRow, `帳單 API 找不到「${expected.description}」列`);
      assert.equal(apiRow.status, expected.status, `「${expected.description}」權威列狀態與判定不符`);

      const row = reconcilePage.row(expected.description, region);
      await expect(row).toHaveCount(1);
      await expect(row.locator('.title')).toHaveText(expected.description);
      await expect(row).toContainText(expected.verdict);
      const actualActions = (await row.getByRole('button').allTextContents()).map((name) => name.trim());
      assert.deepEqual(actualActions, expected.actions,
        `「${expected.description}」可用動作應為 ${expected.actions.join('、') || '無'}，實際為 ${actualActions.join('、') || '無'}`);
    }
  },
);

// T435 `每一列都標示 "{標示}"，並顯示前次結果`
// 核對重複批次每列的醒目標示與前次狀態文字，並以批次 API 確認 status=duplicate 且保留前次結果。
Then(
  '每一列都標示 {string}，並顯示前次結果',
  async ({ world }: { world: FrontendWorld }, marker: string) => {
    const batchId = world.imports['帳單預覽']?.id;
    assert.ok(batchId, '找不到再次上傳的帳單批次');

    const response = await world.api<{
      rows?: Array<{
        rowId: string;
        description: string;
        status: string;
        previousResult?: { status: string } | null;
      }>;
    }>('GET', `/statement-imports/${batchId}`);
    assert.equal(response.status, 200,
      `重新讀取再次上傳帳單失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const rows = response.body.rows ?? [];
    assert.ok(rows.length > 0, '再次上傳批次應至少有一列');

    const resultLabels: Record<string, string> = {
      pending: '待處理',
      suspected_match: '疑似相符',
      linked: '已連結',
      backfilled: '已補記',
      ignored: '已忽略',
      refund_pending: '退款待處理',
      refund_resolved: '已轉退款',
      unprocessable: '無法處理',
    };
    const reconcilePage = new ReconcilePage(world.page);
    const region = reconcilePage.rows;
    await expect(region).toBeVisible();
    for (const apiRow of rows) {
      assert.equal(apiRow.status, 'duplicate', `再次上傳列「${apiRow.description}」應標示 duplicate`);
      assert.ok(apiRow.previousResult, `再次上傳列「${apiRow.description}」缺少前次結果`);
      const previousLabel = resultLabels[apiRow.previousResult.status];
      assert.ok(previousLabel, `不支援「${apiRow.description}」的前次狀態 ${apiRow.previousResult.status}`);

      const row = reconcilePage.row(apiRow.description, region);
      await expect(row).toHaveCount(1);
      await expect(row.locator('.title')).toHaveText(apiRow.description);
      await expect(row.getByText(marker, { exact: true })).toBeVisible();
      await expect(row.getByText(previousLabel, { exact: true })).toBeVisible();
    }
  },
);

// T436 `每一列都沒有可用的處理動作`
// 確認逐列處理區至少有一列，且每列都沒有連結、補記、忽略或選原消費動作。
Then(
  '每一列都沒有可用的處理動作',
  async ({ world }: { world: FrontendWorld }) => {
    const region = new ReconcilePage(world.page).rows;
    await expect(region).toBeVisible();
    const rows = region.locator('.row');
    const rowCount = await rows.count();
    assert.ok(rowCount > 0, '帳單逐列處理區至少要有一列');

    const actionButton = /^(?:連到(?:既有交易|\s|$)|補記$|忽略$|選原消費$)/;
    for (let index = 0; index < rowCount; index++) {
      const row = rows.nth(index);
      const summary = (await row.locator('.title').textContent())?.trim() ?? `第 ${index + 1} 列`;
      const buttons = (await row.getByRole('button').allTextContents()).map((name) => name.trim());
      const availableActions = buttons.filter((name) => actionButton.test(name));
      assert.deepEqual(availableActions, [],
        `「${summary}」不應提供連結、補記、忽略或選原消費動作，實際提供：${availableActions.join('、')}`);
    }
  },
);

// 2026-11-06 帳單對帳改版補上的情境。
const rowOf = (world: FrontendWorld, description: string) => new ReconcilePage(world.page).row(description);
const actOnRow = async (world: FrontendWorld, description: string, action: string, operation: string) => {
  const saved = world.page.waitForResponse((response) => response.request().method() === "POST" && new RegExp(`/rows/[^/]+/${operation}$`).test(new URL(response.url()).pathname));
  await rowOf(world, description).getByRole("button", { name: action, exact: true }).click();
  return saved;
};

When('{string} 把 {string} 這一列連到 {string}', async ({ world }: { world: FrontendWorld }, userName: string, description: string, title: string) => {
  world.currentUserName = userName;
  const saved = await actOnRow(world, description, `連到 ${title}`, "link");
  assert.equal(saved.status(), 200, "連結應成功");
  await settle(world.page);
});

Then('{string} 這一列顯示 {string}，並可查看支出', async ({ world }: { world: FrontendWorld }, description: string, status: string) => {
  const row = rowOf(world, description);
  await expect(row.getByText(status, { exact: true })).toBeVisible();
  await expect(row.getByRole("link", { name: "查看支出", exact: true })).toBeVisible();
});

Given('{string} 之後用 {string} 記了一筆 {date} 的 {string} {amount}', async ({ world }: { world: FrontendWorld }, userName: string, source: string, date: string, title: string, amount: number) => {
  world.currentUserName = userName;
  const settings = await world.api<{ categories: Array<{ categoryId: string; kind: string; archived: boolean }>; paymentSources: Array<{ paymentSourceId: string; name: string }> }>("GET", "/settings", {}, userName);
  const category = settings.body.categories.find((item) => item.kind === "expense" && !item.archived);
  const paymentSource = settings.body.paymentSources.find((item) => item.name === source);
  assert.ok(category && paymentSource, "找不到分類或付款來源");
  const created = await world.api<{ transactionId?: string }>("POST", "/transactions", { body: { kind: "expense", title, amount, transactionDate: date, categoryId: category.categoryId, paymentMethod: "credit_card", paymentSourceId: paymentSource.paymentSourceId } }, userName);
  assert.equal(created.status, 201, `建立支出失敗：${JSON.stringify(created.body)}`);
  await world.page.reload();
  await settle(world.page);
});

When('{string} 把 {string} 這一列連到既有交易 {string}', async ({ world }: { world: FrontendWorld }, userName: string, description: string, title: string) => {
  world.currentUserName = userName;
  const page = world.page;
  const row = rowOf(world, description);
  await row.getByRole("button", { name: "連到既有交易", exact: true }).click();
  await row.getByLabel(/要連到哪一筆/).and(page.locator("input")).click();
  await page.getByRole("option").filter({ hasText: title }).click();
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/link$/.test(new URL(response.url()).pathname));
  await row.getByRole("button", { name: "確認連結", exact: true }).click();
  assert.equal((await saved).status(), 200, "連結應成功");
  await settle(page);
});

When('{string} 把 {string} 這一列的原消費選為 {string}', async ({ world }: { world: FrontendWorld }, userName: string, description: string, title: string) => {
  world.currentUserName = userName;
  const page = world.page;
  const row = rowOf(world, description);
  await row.getByRole("button", { name: "選原消費", exact: true }).click();
  await row.getByLabel(/這筆退款的原消費/).and(page.locator("input")).click();
  await page.getByRole("option").filter({ hasText: title }).click();
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/refund$/.test(new URL(response.url()).pathname));
  await row.getByRole("button", { name: "確認退款", exact: true }).click();
  assert.equal((await saved).status(), 200, "轉退款應成功");
  await settle(page);
});

Then('{string} 這一列顯示 {string}，金額是 −{amount}', async ({ world }: { world: FrontendWorld }, description: string, status: string, amount: number) => {
  const row = rowOf(world, description);
  await expect(row.getByText(status, { exact: true })).toBeVisible();
  await expect(row.locator(".side span")).toHaveText(`−NT$ ${amount.toLocaleString("zh-TW")}`);
});

When('{string} 回到帳單對帳', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  await world.page.goto("/reconcile");
  await settle(world.page);
});

Then('匯入紀錄顯示這份帳單 {string}，點進去可以繼續處理', async ({ world }: { world: FrontendWorld }, status: string) => {
  const page = world.page;
  const entry = page.getByRole("region", { name: "匯入紀錄" }).getByRole("link").filter({ hasText: status });
  await expect(entry).toHaveCount(1);
  await entry.click();
  await expect(new ReconcilePage(page).rows).toBeVisible();
});

When('{string} 取消這份帳單的預覽', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = world.page;
  const removed = page.waitForResponse((response) => response.request().method() === "DELETE");
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal((await removed).status(), 204, "取消應成功");
  await page.waitForURL((url) => url.pathname === "/reconcile" && !url.searchParams.has("batch"));
  await settle(page);
});

Then('匯入紀錄沒有帳單，帳上也沒有這份預覽', async ({ world }: { world: FrontendWorld }) => {
  await expect(world.page.getByText("還沒有匯入過帳單。", { exact: true })).toBeVisible();
  const list = await world.api<{ items?: unknown[] }>("GET", "/statement-imports", {}, world.currentUserName!);
  assert.equal(list.body.items?.length, 0, "預覽不應留下");
});

Then('預覽列出前幾列的內容', async ({ world }: { world: FrontendWorld }) => {
  const table = world.page.getByRole("region", { name: "帳單前幾列" }).getByRole("table");
  await expect(table.getByRole("row").filter({ hasText: "某餐廳" })).toContainText("NT$ 600");
  await expect(table.getByRole("row").filter({ hasText: "服飾店" })).toContainText("−NT$ 300");
});

Given('這份帳單的欄位名稱是銀行自訂的', async ({ world }: { world: FrontendWorld }) => {
  world.csvFile = writeTempFile("statement-custom-columns.csv", buildCsv(["入帳時間", "明細", "新台幣"], [["2026-10-10", "某餐廳", "600"], ["2026-10-12", "便利商店", "85"]]));
});

When('{string} 上傳後手動對應日期 {string}、金額 {string}、摘要 {string}', async ({ world }: { world: FrontendWorld }, userName: string, date: string, amount: string, description: string) => {
  world.currentUserName = userName;
  const page = world.page;
  await page.locator('input[type="file"]').setInputFiles(world.csvFile!);
  await page.getByRole("button", { name: "上傳並預覽", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "認不出這份帳單的欄位名稱" })).toBeVisible();
  await selectMantineOption(page, page.getByLabel("日期欄位", { exact: true }), date);
  await selectMantineOption(page, page.getByLabel("金額欄位", { exact: true }), amount);
  await selectMantineOption(page, page.getByLabel("摘要欄位", { exact: true }), description);
  await page.getByRole("button", { name: "上傳並預覽", exact: true }).click();
  await expect(page.getByRole("button", { name: "確認匯入", exact: true })).toBeVisible();
});

Then('預覽顯示 {string} 金額 {amount}', async ({ world }: { world: FrontendWorld }, description: string, amount: number) => {
  const table = world.page.getByRole("region", { name: "帳單前幾列" }).getByRole("table");
  await expect(table.getByRole("row").filter({ hasText: description })).toContainText(`NT$ ${amount.toLocaleString("zh-TW")}`);
});

When('{string} 點選確認匯入，遇到連線失敗後再按一次', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = world.page;
  let lost = false;
  await page.route(/\/api\/v1\/statement-imports\/[^/]+\/confirm$/, async (route) => {
    if (lost) { await route.fallback(); return; }
    lost = true;
    await route.fetch();
    await route.abort("connectionfailed");
  });
  await page.getByRole("button", { name: "確認匯入", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "連線失敗" })).toBeVisible();
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/confirm$/.test(new URL(response.url()).pathname));
  await page.getByRole("button", { name: "確認匯入", exact: true }).click();
  assert.equal((await saved).status(), 200, "重按應回傳前次結果");
  await settle(page);
});

Then('帳單已確認並顯示逐列處理區', async ({ world }: { world: FrontendWorld }) => {
  await expect(new ReconcilePage(world.page).rows).toBeVisible();
  await expect(world.page.getByRole("button", { name: "確認匯入", exact: true })).toHaveCount(0);
});

// 2026-11-07：退款列忽略與復原。
async function statementRowItem(world: FrontendWorld, summary: string) {
  const row = world.page.locator("article.row").filter({ has: world.page.locator(".title", { hasText: summary }) });
  await row.waitFor({ state: "visible" });
  return row;
}

async function batchRow(world: FrontendWorld, summary: string) {
  const batchId = world.imports["已確認帳單"]?.id;
  assert.ok(batchId, "找不到已確認的帳單批次");
  const batch = await world.api<{ rows?: Array<{ rowId: string; description: string; status: string; transactionId?: string | null }> }>("GET", `/statement-imports/${batchId}`);
  assert.equal(batch.status, 200, `重新讀取帳單批次失敗（${batch.status}）`);
  const row = batch.body.rows?.find((item) => item.description === summary);
  assert.ok(row, `帳單批次找不到「${summary}」列`);
  return { batchId, row };
}

Given(
  "{string} 已把 {string} 這一列補記為分類 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, summary: string, categoryName: string) => {
    const { batchId, row } = await batchRow(world, summary);
    const settings = await world.api<{ categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }> }>("GET", "/settings", {}, userName);
    const category = settings.body.categories?.find((item) => item.name === categoryName && item.kind === "expense" && !item.archived);
    assert.ok(category, `找不到可用支出分類「${categoryName}」`);
    const response = await world.api("POST", `/statement-imports/${batchId}/rows/${row.rowId}/backfill`, { body: { categoryId: category.categoryId } }, userName);
    assert.equal(response.status, 201, `補記「${summary}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    await world.page.reload();
    await settle(world.page);
  },
);

When(
  "{string} 忽略 {string} 這一列",
  async ({ world }: { world: FrontendWorld }, userName: string, summary: string) => {
    world.currentUserName = userName;
    const row = await statementRowItem(world, summary);
    const done = world.page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/ignore"));
    await row.getByRole("button", { name: "忽略", exact: true }).click();
    assert.equal((await done).status(), 200, `忽略「${summary}」應成功`);
    await settle(world.page);
  },
);

When(
  "{string} 復原 {string} 這一列並確認",
  async ({ world }: { world: FrontendWorld }, userName: string, summary: string) => {
    world.currentUserName = userName;
    const row = await statementRowItem(world, summary);
    await row.getByRole("button", { name: `復原「${summary}」`, exact: true }).click();
    const confirm = row.getByRole("group", { name: `確認復原「${summary}」` });
    await confirm.waitFor({ state: "visible" });
    const done = world.page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/undo"));
    await confirm.getByRole("button", { name: "確認復原", exact: true }).click();
    assert.equal((await done).status(), 200, `復原「${summary}」應成功`);
    await settle(world.page);
  },
);

Then(
  "{string} 這一列顯示 {string}，並可以復原",
  async ({ world }: { world: FrontendWorld }, summary: string, statusLabel: string) => {
    const row = await statementRowItem(world, summary);
    await expect(row.locator(".side strong")).toHaveText(statusLabel);
    await expect(row.getByRole("button", { name: `復原「${summary}」`, exact: true })).toBeVisible();
    const { row: stored } = await batchRow(world, summary);
    assert.equal(stored.status, { 已忽略: "ignored", 已補記: "backfilled", 已連結: "linked", 已轉退款: "refund_resolved" }[statusLabel], `「${summary}」列狀態不符`);
  },
);

Then(
  "{string} 這一列回到 {string}，帳上沒有 {string}",
  async ({ world }: { world: FrontendWorld }, summary: string, statusLabel: string, title: string) => {
    const row = await statementRowItem(world, summary);
    await expect(row.locator(".side strong")).toHaveText(statusLabel);
    await expect(row.getByRole("button", { name: "補記", exact: true })).toBeVisible();
    const { row: stored } = await batchRow(world, summary);
    assert.equal(stored.transactionId ?? null, null, `「${summary}」列不應再關聯交易`);
    const snapshot = await world.snapshot(world.currentUserName);
    assert.equal((snapshot.transactions ?? []).filter((item) => (item as { title?: string }).title === title).length, 0, `帳上不應再有「${title}」`);
  },
);

// 2026-11-08 重新走查補充（R13）。
Then('預覽說明 {string}', async ({ world }: { world: FrontendWorld }, message: string) => {
  await expect(world.page.locator(".statement-preview").getByText(message, { exact: false })).toBeVisible();
});

Given('{string} 的預設支出分類是 {string}', async ({ world }: { world: FrontendWorld }, userName: string, categoryName: string) => {
  const settings = await world.api<{
    ledgerVersion: number;
    defaults: { paymentMethod: string | null; paymentSource: { paymentSourceId: string } | null };
    categories: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
  }>("GET", "/settings", {}, userName);
  assert.equal(settings.status, 200, `讀取設定失敗（${settings.status}）`);
  const category = settings.body.categories.find((item) => item.name === categoryName && item.kind === "expense" && !item.archived);
  assert.ok(category, `找不到可用支出分類「${categoryName}」`);
  const updated = await world.api("PUT", "/ledger/defaults", {
    body: { defaultCategoryId: category.categoryId, defaultPaymentMethod: settings.body.defaults.paymentMethod, defaultPaymentSourceId: settings.body.defaults.paymentSource?.paymentSourceId ?? null },
    headers: { "if-match": String(settings.body.ledgerVersion) },
  }, userName);
  assert.equal(updated.status, 200, `設定預設支出分類失敗（${updated.status}）：${JSON.stringify(updated.body)}`);
});

When('{string} 打開 {string} 這一列的補記', async ({ world }: { world: FrontendWorld }, userName: string, summary: string) => {
  world.currentUserName = userName;
  const row = await statementRowItem(world, summary);
  await row.getByRole("button", { name: "補記", exact: true }).click();
});

Then('補記的分類已帶入 {string}，可以直接補記', async ({ world }: { world: FrontendWorld }, categoryName: string) => {
  const form = world.page.locator(".statement-backfill");
  await expect(form.getByRole("radiogroup", { name: "分類", exact: true }).getByRole("radio", { name: categoryName, exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(form.getByRole("button", { name: "補記", exact: true })).toBeEnabled();
});

// ───────────── 兩層分類（帳單對帳/dsl.md「兩層分類」） ─────────────

When(
  '{string} 把 {string} 這一列補記為大類 {string}、子類別 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, summary: string, group: string, child: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const row = new ReconcilePage(page).row(summary);
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: '補記', exact: true }).click();
    const panel = page.getByRole('region', { name: '處理帳單列', exact: true });
    await expect(panel).toBeVisible();
    await panel.getByRole('radiogroup', { name: '分類', exact: true }).getByRole('radio', { name: group, exact: true }).click();
    await panel.getByRole('radiogroup', { name: `${group}的子類別`, exact: true }).getByRole('radio', { name: child, exact: true }).click();
    const saved = page.waitForResponse((response) =>
      response.request().method() === 'POST' &&
      /^\/api\/v1\/statement-imports\/[^/]+\/rows\/[^/]+\/backfill$/.test(new URL(response.url()).pathname),
    );
    await panel.locator('.statement-backfill').getByRole('button', { name: '補記', exact: true }).click();
    const response = await saved;
    assert.equal(response.status(), 201, `補記「${summary}」失敗（${response.status()}）`);
    assert.equal(response.request().postDataJSON().categoryId, await categoryIdOf(world, group, child), '送出的分類應是選到的子類別');
    const [, batchId, rowId] = new URL(response.url()).pathname.match(/^\/api\/v1\/statement-imports\/([^/]+)\/rows\/([^/]+)\/backfill$/) ?? [];
    world.memo[`backfill:${summary}`] = { batchId, rowId };
    await settle(page);
  },
);

Then('{string} 這一列補記的支出分類是 {string}', async ({ world }: { world: FrontendWorld }, summary: string, path: string) => {
  await expect(new ReconcilePage(world.page).row(summary).getByText('已補記', { exact: true })).toBeVisible();
  const target = world.memo[`backfill:${summary}`] as { batchId?: string; rowId?: string } | undefined;
  assert.ok(target?.batchId && target.rowId, `找不到「${summary}」的補記紀錄`);
  const batch = await world.api<{ rows?: Array<{ rowId: string; transactionId?: string | null }> }>('GET', `/statement-imports/${target.batchId}`);
  const transactionId = batch.body.rows?.find((item) => item.rowId === target.rowId)?.transactionId;
  assert.ok(transactionId, `「${summary}」這一列沒有連到補記的支出`);
  const transaction = await world.api<{ category?: { name: string; parentName?: string | null } | null }>('GET', `/transactions/${transactionId}`);
  assert.deepEqual({ name: transaction.body.category?.name, parentName: transaction.body.category?.parentName ?? null }, categoryFromPath(path), `「${summary}」補記的支出分類不符`);
});
