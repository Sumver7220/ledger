// 權威 DSL：specs/truth/features/frontend/資料匯入與備份/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { DataTable } from "@cucumber/cucumber";
import { buildFullBackup, buildPrototypeBackup } from "../../shared/files/backup";
import { writeTempFile } from "../../shared/files/temp";
import { parseAmount } from "../../shared/parse";
import { query } from "../../shared/db";
import { expect } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { selectMantineMonth } from "../support/mantine-controls";
import { PAGE_PATHS } from "../pages";
import { DataImportPage } from "../pages/data-import.page";
import { SettingsPage } from "../pages/settings.page";
import { openPrototype, prototypeStorageHash, writePrototypeStorage } from "../support/prototype";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

// T483 `差異報告顯示：`
// 比對畫面差異表格與完成匯入 API 的 diffReport 權威來源/正式版筆數及金額。
Then(
  "差異報告顯示：",
  async ({ world }: { world: FrontendWorld }, dataTable: DataTable) => {
    const expected = dataTable.hashes().map((row) => {
      const item = row["項目"]?.trim();
      assert.ok(item, "差異報告項目必填");
      const sourceText = row["來源"]?.trim();
      const importedText = row["正式版"]?.trim();
      const differenceText = row["差異"]?.trim();
      assert.ok(sourceText && importedText && differenceText, `差異報告「${item}」欄位不可空白`);
      return {
        item,
        source: parseAmount(sourceText),
        imported: parseAmount(importedText),
        difference: parseAmount(differenceText),
      };
    });
    assert.ok(expected.length > 0, "差異報告至少需要一列");
    assert.deepEqual(expected.map(({ item }) => item), ["收支筆數", "收支金額"],
      "差異報告應列出收支筆數與收支金額");

    const page = await world.pageFor(world.currentUserName!);
    const reportTable = page.getByRole("table");
    await expect(reportTable).toHaveCount(1);
    const rows = await reportTable.getByRole("row").all();
    assert.equal(rows.length, expected.length + 1, "差異報告畫面列數不符");
    const headers = await rows[0]!.getByRole("columnheader").allTextContents();
    assert.deepEqual(headers.map((value) => value.trim()), ["項目", "來源", "正式版", "差異"],
      "差異報告表頭不符");
    const rendered = await Promise.all(rows.slice(1).map(async (row) =>
      (await row.getByRole("cell").allTextContents()).map((value) => value.trim()),
    ));
    assert.deepEqual(rendered, expected.map(({ item, source, imported, difference }) =>
      item === "收支金額"
        ? [item, `NT$ ${source.toLocaleString("zh-TW")}`, `NT$ ${imported.toLocaleString("zh-TW")}`, `${difference < 0 ? "−" : ""}NT$ ${Math.abs(difference).toLocaleString("zh-TW")}`]
        : [item, source.toLocaleString("zh-TW"), imported.toLocaleString("zh-TW"), difference.toLocaleString("zh-TW")],
    ), "差異報告畫面值不符");

    const response = world.lastApiResponse;
    assert.ok(response, "完成匯入後沒有記錄 API 回應");
    assert.equal(response.method, "POST", "差異報告應由確認匯入回應提供");
    assert.match(new URL(response.url).pathname, /\/api\/v1\/data-imports\/[^/]+\/confirm$/,
      "最後一筆 API 回應應為確認匯入");
    assert.equal(response.status, 200, `確認匯入失敗（${response.status}）`);
    const diffReport = response.body?.diffReport;
    assert.ok(diffReport, "確認匯入 API 缺少 diffReport");
    for (const row of expected) {
      const actual = row.item === "收支筆數"
        ? { source: diffReport.source?.transactionCount, imported: diffReport.imported?.transactionCount }
        : { source: diffReport.source?.transactionTotal, imported: diffReport.imported?.transactionTotal };
      assert.deepEqual(actual, { source: row.source, imported: row.imported },
        `diffReport「${row.item}」權威數值不符`);
      assert.equal(row.difference, row.imported - row.source, `差異報告「${row.item}」差異值計算不符`);
    }
    const hasDifference = expected.some((row) => row.difference !== 0);
    if (hasDifference) assert.ok(diffReport.differences?.length > 0, "diffReport 應列出差異內容");
    else assert.deepEqual(diffReport.differences, [], "無差異時 diffReport.differences 應為空");
  },
);

// T485 `原型頁面裡的資料沒有被改動或清除`
// 在相同 browser context 重新開啟原型頁，確認 localStorage 雜湊與匯入前一致。
Then(
  "原型頁面裡的資料沒有被改動或清除",
  async ({ world }: { world: FrontendWorld }) => {
    assert.ok(world.prototypeStorageHash, "尚未記錄原型頁面的 localStorage 雜湊");

    const user = await world.user();
    const page = await world.pageFor(user.name);
    const prototypePage = await openPrototype(page.context());
    try {
      const currentHash = await prototypeStorageHash(prototypePage);
      assert.equal(currentHash, world.prototypeStorageHash,
        "原型頁面的 localStorage 資料在正式版匯入後遭到改動或清除");
    } finally {
      await prototypePage.close();
    }
  },
);

// T476 `原型頁面在同一個瀏覽器中存有 {筆數} 筆收支`
// 在同一隔離 browser context 載入唯讀原型頁，寫入合成交易並保存 localStorage 雜湊。
Given(
  /^原型頁面在同一個瀏覽器中存有 (\d+) 筆收支$/,
  async ({ world }: { world: FrontendWorld }, countText: string) => {
    const count = Number(countText);
    assert.ok(Number.isSafeInteger(count) && count >= 0, `原型收支筆數必須是非負整數：${countText}`);

    const user = await world.user();
    const ownerPage = await world.pageFor(user.name);
    const context = ownerPage.context();
    const prototypePage = await openPrototype(context);
    const transactions = Array.from({ length: count }, (_, index) => ({
      id: 1_000_000 + index,
      amount: 1,
      title: `原型收支 ${index + 1}`,
      category: "餐飲",
      method: "信用卡",
      source: "主要信用卡",
      date: "2026-10-01",
      kind: "expense",
    }));

    await writePrototypeStorage(prototypePage, {
      "daily-ledger-tx": JSON.stringify(transactions),
      "daily-ledger-rec": "[]",
      "daily-ledger-inst": "[]",
      "daily-ledger-budgets": "null",
      "daily-ledger-prefs": "null",
    });
    await prototypePage.reload();
    world.prototypeStorageHash = await prototypeStorageHash(prototypePage);
  },
);

// T477 `"{使用者}" 的帳本有 {筆數} 筆收支，合計 {金額}`
// 透過帳務 API 建立既有收支，供完整備份拒絕與取代情境使用。
Given(
  /^"([^"]+)" 的帳本有 (\d+) 筆收支，合計 ([\d,]+)$/,
  async ({ world }: { world: FrontendWorld }, userName: string, countText: string, totalText: string) => {
    const count = Number(countText);
    const total = parseAmount(totalText);
    assert.ok(Number.isSafeInteger(count) && count >= 0, `收支筆數必須是非負整數：${countText}`);
    assert.ok(Number.isSafeInteger(total) && total >= 0, `收支合計必須是非負整數：${totalText}`);
    assert.ok(count === 0 ? total === 0 : total >= count,
      "收支合計必須能分配為正整數金額");

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; sourceType?: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    const category = settings.body.categories?.find((item) =>
      item.name === "餐飲" && item.kind === "expense" && !item.archived,
    );
    assert.ok(category?.categoryId, "測試帳本缺少可用的「餐飲」支出分類");
    const paymentSource = settings.body.paymentSources?.find((item) => item.name === "現金" && !item.archived);
    assert.ok(paymentSource?.paymentSourceId, "測試帳本缺少可用的現金付款來源");

    const baseAmount = count ? Math.floor(total / count) : 0;
    const remainder = count ? total % count : 0;
    for (let index = 0; index < count; index += 1) {
      const title = `備份前既有收支 ${index + 1}`;
      const createdResponse: { status: number; body: { transactionId?: string; version?: number } } =
        await world.api<{ transactionId?: string; version?: number }>("POST", "/transactions", {
        body: {
          kind: "expense",
          amount: baseAmount + (index < remainder ? 1 : 0),
          title,
          transactionDate: "2026-10-01",
          categoryId: category.categoryId,
          paymentMethod: paymentSource.sourceType === "cash" ? "cash" : "credit_card",
          paymentSourceId: paymentSource.paymentSourceId,
        },
      }, userName);
      assert.equal(createdResponse.status, 201,
        `建立既有收支「${title}」失敗（${createdResponse.status}）：${JSON.stringify(createdResponse.body)}`);
      assert.ok(createdResponse.body.transactionId, `建立既有收支「${title}」的回應缺少 transactionId`);
      world.transactions[title] = { id: createdResponse.body.transactionId, version: createdResponse.body.version };
    }
  },
);

// T471 `"{使用者}" 從原型匯出的備份含收支 {筆數} 筆合計 {金額}、固定支出 {固定數} 項、分期 {分期數} 項、預算 {預算數} 組、無法辨識 {無法辨識數} 項`
// 建立符合 prototype/ 原型匯出格式的合成備份，並將暫存檔路徑回寫給後續上傳步驟。
Given(
  /^"([^"]+)" 從原型匯出的備份含收支 (\d+) 筆合計 ([\d,]+)、固定支出 (\d+) 項、分期 (\d+) 項、預算 (\d+) 組、無法辨識 (\d+) 項$/,
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    transactionCount: number,
    transactionTotalText: string,
    fixedCount: number,
    installmentCount: number,
    budgetCount: number,
    unrecognizedCount: number,
  ) => {
    await world.user(userName);
    const transactionTotal = parseAmount(transactionTotalText);
    if (!Number.isSafeInteger(transactionCount) || transactionCount < 0 ||
      !Number.isSafeInteger(transactionTotal) || transactionTotal < 0 ||
      !Number.isSafeInteger(fixedCount) || fixedCount < 0 ||
      !Number.isSafeInteger(installmentCount) || installmentCount < 0 ||
      !Number.isSafeInteger(budgetCount) || budgetCount < 0 ||
      !Number.isSafeInteger(unrecognizedCount) || unrecognizedCount < 0) {
      throw new Error("原型備份數量與金額必須是非負整數");
    }
    if (transactionCount === 0 ? transactionTotal !== 0 : transactionTotal < transactionCount) {
      throw new Error("原型備份收支總額必須能分配為正整數金額");
    }

    const baseAmount = transactionCount ? Math.floor(transactionTotal / transactionCount) : 0;
    const remainder = transactionCount ? transactionTotal % transactionCount : 0;
    const tx = Array.from({ length: transactionCount }, (_, index) => ({
      id: 1_000_000 + index,
      amount: baseAmount + (index < remainder ? 1 : 0),
      title: `原型收支 ${index + 1}`,
      category: "餐飲",
      method: "信用卡",
      source: "主要信用卡",
      date: "2026-10-01",
      kind: "expense",
    }));
    const rec = [
      ...Array.from({ length: fixedCount }, (_, index) => ({
        title: index === 0 ? "影音訂閱" : `固定支出 ${index + 1}`,
        amount: 99,
        day: 31,
        kind: "固定支出",
      })),
      ...Array.from({ length: unrecognizedCount }, (_, index) => ({
        title: `無法辨識內容 ${index + 1}`,
        amount: 1,
        day: 1,
        kind: "未知類型",
      })),
    ];
    const inst = Array.from({ length: installmentCount }, (_, index) => ({
      id: `prototype-installment-${index + 1}`,
      title: index === 0 ? "手機" : `分期 ${index + 1}`,
      amount: 1_000,
      total: 12,
      part: 1,
    }));
    const budgets = {
      total: 0,
      incomeExpected: 0,
      categories: Object.fromEntries(
        Array.from({ length: budgetCount }, (_, index) => [index === 0 ? "餐飲" : `分類 ${index + 1}`, 3_000]),
      ),
    };
    const prefs = { category: "餐飲", method: "信用卡", source: "主要信用卡" };

    world.backupFile = writeTempFile(
      "prototype-backup.json",
      buildPrototypeBackup({ tx, rec, inst, budgets, prefs }),
    );
  },
);

// T472 `"{使用者}" 正在 "{頁面}" 頁`
// 從設定的資料區進入指定匯入頁，並等待對應上傳區可見。
Given(
  '{string} 正在 {string} 頁',
  async ({ world }: { world: FrontendWorld }, userName: string, pageName: string) => {
    const page = await world.pageFor(userName);
    await new SettingsPage(page).goto();
    await settle(page);

    if (!["原型資料接續", "從完整備份還原"].includes(pageName)) {
      throw new Error(`不支援的資料匯入頁「${pageName}」`);
    }

    await page.getByRole("link", { name: pageName, exact: true }).click();
    await settle(page);
    await expect(page.getByRole("heading", { name: pageName, exact: true })).toBeVisible();

    const uploadLabel = pageName === "原型資料接續" ? "原型匯出的備份" : "完整備份檔";
    await expect(page.getByText(uploadLabel, { exact: false })).toBeVisible();
  },
);

// T473 `"{使用者}" 正在這份原型備份的預覽`
// 上傳前一個 Given 產生的合成原型備份，並等待匯入 API 與預覽畫面完成。
Given(
  '{string} 正在這份原型備份的預覽',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    if (!world.backupFile) throw new Error("尚未準備原型備份檔");

    const page = await world.pageFor(userName);
    const importPage = new DataImportPage(page);
    await importPage.gotoPrototype();
    await settle(page);
    const upload = await importPage.uploadPrototypeBackup(world.backupFile);
    assert.equal(upload.status(), 201, `原型備份預覽上傳失敗（${upload.status()}）`);
    await settle(page);
    await importPage.expectPreview();
  },
);

// T474 `"{使用者}" 正在這份原型備份的預覽，且已選擇預算套用到 {月份}、"{分期}" 已處理 {已處理期數} 期從 {分期起月}開始、"{固定支出}" 從 {固定起月}開始`
// 依可存取標籤填入預算月份、分期處理進度與固定支出起始月份，逐一等待 choices API 完成。
Given(
  /^"([^"]+)" 正在這份原型備份的預覽，且已選擇預算套用到 (\d{4} 年 \d{1,2} 月)、"([^"]+)" 已處理 (\d+) 期從 (\d{4} 年 \d{1,2} 月)開始、"([^"]+)" 從 (\d{4} 年 \d{1,2} 月)開始$/,
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    budgetMonth: string,
    installmentName: string,
    processedPeriodsText: string,
    installmentStartMonth: string,
    fixedName: string,
    fixedStartMonth: string,
  ) => {
    if (!world.backupFile) throw new Error("尚未準備原型備份檔");
    const page = await world.pageFor(userName);
    const importPage = new DataImportPage(page);
    await importPage.gotoPrototype();
    await settle(page);
    const upload = await importPage.uploadPrototypeBackup(world.backupFile);
    assert.equal(upload.status(), 201, `原型備份預覽上傳失敗（${upload.status()}）`);
    await settle(page);
    await importPage.expectPreview();

    const processedPeriods = Number(processedPeriodsText);
    assert.ok(Number.isSafeInteger(processedPeriods) && processedPeriods >= 0,
      `已處理期數必須是非負整數：${processedPeriodsText}`);

    const budgetInput = importPage.budgetMonthInput;
    await expect(budgetInput).toBeVisible();
    let response = await importPage.saveChoice(() => selectMantineMonth(page, budgetInput, budgetMonth));
    assert.equal(response.status(), 200, "預算月份選擇應成功保存");
    await settle(page);

    const installmentGroup = importPage.planGroup("分期", installmentName);
    await expect(installmentGroup).toBeVisible();
    const processedInput = installmentGroup.getByLabel("已處理期數", { exact: true });
    const installmentMonthInput = installmentGroup.getByLabel("第 1 期月份", { exact: true });
    await expect(processedInput).toBeVisible();
    await expect(installmentMonthInput).toBeVisible();

    response = await importPage.saveChoice(() => processedInput.fill(String(processedPeriods)));
    assert.equal(response.status(), 200, "分期已處理期數應成功保存");
    await settle(page);

    response = await importPage.saveChoice(() => selectMantineMonth(page, installmentMonthInput, installmentStartMonth));
    assert.equal(response.status(), 200, "分期起始月份應成功保存");
    await settle(page);

    const fixedGroup = importPage.planGroup("固定支出", fixedName);
    await expect(fixedGroup).toBeVisible();
    const fixedMonthInput = fixedGroup.getByLabel("從哪個月份開始", { exact: true });
    await expect(fixedMonthInput).toBeVisible();
    response = await importPage.saveChoice(() => selectMantineMonth(page, fixedMonthInput, fixedStartMonth));
    assert.equal(response.status(), 200, "固定支出起始月份應成功保存");
    await settle(page);
  },
);

// T475 `"{使用者}" 正在這份原型備份的預覽，且已完成所有選擇`
// 使用範例指定的月份與分期進度完成匯入選擇，等待確認匯入按鈕可用。
Given(
  '{string} 正在這份原型備份的預覽，且已完成所有選擇',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    if (!world.backupFile) {
      const transactionCount = 120;
      const transactionTotal = 85_400;
      const baseAmount = Math.floor(transactionTotal / transactionCount);
      const remainder = transactionTotal % transactionCount;
      const transactions = Array.from({ length: transactionCount }, (_, index) => ({
        id: 1_000_000 + index,
        amount: baseAmount + (index < remainder ? 1 : 0),
        title: `原型收支 ${index + 1}`,
        category: "餐飲",
        method: "信用卡",
        source: "主要信用卡",
        date: "2026-10-01",
        kind: "expense",
      }));
      world.backupFile = writeTempFile("prototype-backup.json", buildPrototypeBackup({
        tx: transactions,
        rec: [{ title: "影音訂閱", amount: 99, day: 31, kind: "固定支出" }],
        inst: [{ id: "prototype-installment-1", title: "手機", amount: 1_000, total: 12, part: 1 }],
        budgets: { total: 0, incomeExpected: 0, categories: { 餐飲: 3_000 } },
        prefs: { category: "餐飲", method: "信用卡", source: "主要信用卡" },
      }));
    }

    const page = await world.pageFor(userName);
    const importPage = new DataImportPage(page);
    await importPage.gotoPrototype();
    await settle(page);
    const upload = await importPage.uploadPrototypeBackup(world.backupFile);
    assert.equal(upload.status(), 201, `原型備份預覽上傳失敗（${upload.status()}）`);
    await settle(page);
    await importPage.expectPreview();
    const saveChoice = async (fill: () => Promise<void>) => {
      const response = await importPage.saveChoice(fill);
      assert.equal(response.status(), 200, "匯入選擇應成功保存");
      await settle(page);
    };

    const budgetInput = importPage.budgetMonthInput;
    await expect(budgetInput).toBeVisible();
    await saveChoice(() => selectMantineMonth(page, budgetInput, "2026-10"));

    const installmentGroup = importPage.planGroup("分期", "手機");
    await expect(installmentGroup).toBeVisible();
    await saveChoice(() => installmentGroup.getByLabel("已處理期數", { exact: true }).fill("2"));
    await saveChoice(() => selectMantineMonth(page, installmentGroup.getByLabel("第 1 期月份", { exact: true }), "2026-08"));

    const fixedGroup = importPage.planGroup("固定支出", "影音訂閱");
    await expect(fixedGroup).toBeVisible();
    await saveChoice(() => selectMantineMonth(page, fixedGroup.getByLabel("從哪個月份開始", { exact: true }), "2026-01"));

    const confirmButton = page.getByRole("button", { name: "確認匯入", exact: true });
    await expect(confirmButton).toBeVisible();
    await expect(confirmButton).toBeEnabled();
  },
);

// T478 `"{使用者}" 正在一份內含收支 {筆數} 筆的完整備份預覽`
// 建立可上傳的正式版備份，透過完整備份檔案欄位送出並等待還原預覽。
Given(
  '{string} 正在一份內含收支 {int} 筆的完整備份預覽',
  async ({ world }: { world: FrontendWorld }, userName: string, transactionCount: number) => {
    await world.user(userName);
    assert.ok(Number.isSafeInteger(transactionCount) && transactionCount > 0,
      `完整備份收支筆數必須是正整數：${transactionCount}`);

    const transactionTotal = 20_000;
    assert.ok(transactionTotal >= transactionCount,
      `完整備份合計不足以配置 ${transactionCount} 筆正整數收支`);
    const baseAmount = Math.floor(transactionTotal / transactionCount);
    const remainder = transactionTotal % transactionCount;
    const transactions = Array.from({ length: transactionCount }, (_, index) => ({
      transactionId: randomUUID(),
      kind: "expense",
      amount: baseAmount + (index < remainder ? 1 : 0),
      title: `完整備份收支 ${index + 1}`,
      transactionDate: "2026-11-01",
    }));
    world.backupFile = writeTempFile(
      "full-backup.json",
      buildFullBackup({ transactions }),
    );

    const page = await world.pageFor(userName);
    await page.goto("/settings/import");
    await settle(page);
    const fileInput = page.locator('input[type="file"]');
    await expect(fileInput).toBeAttached();
    const uploadResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "POST" && url.pathname === "/api/v1/data-imports";
    });
    await fileInput.setInputFiles(world.backupFile);
    const response = await uploadResponse;
    assert.equal(response.status(), 201, `完整備份預覽上傳失敗（${response.status()}）`);
    await settle(page);
    await expect(page.getByRole("heading", { name: "還原預覽", exact: true })).toBeVisible();
  },
);

// T479 `"{使用者}" 上傳這份原型備份`
// 依操作前快照與檔案選擇器上傳合成原型備份，等待匯入 API 與預覽完成。
When(
  '{string} 上傳這份原型備份',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    if (!world.backupFile) throw new Error("尚未準備原型備份檔");

    const page = await world.pageFor(userName);
    world.beforeSnapshot = await world.snapshot(userName);

    const uploadResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "POST" && url.pathname === "/api/v1/data-imports";
    });
    await page.locator('input[type="file"]').setInputFiles(world.backupFile);
    await page.getByRole("button", { name: "上傳並預覽", exact: true }).click();

    const response = await uploadResponse;
    assert.equal(response.status(), 201,
      `原型備份預覽上傳失敗（${response.status()}）`);
    await settle(page);
    await expect(page.getByRole("heading", { name: "預覽", exact: true })).toBeVisible();
  },
);

// T480 `"{使用者}" 上傳一份含有負金額交易的完整備份`
// 上傳含 −100 交易的有效格式備份，等待拒絕回應；response tracker 供共用錯誤步驟檢查。
When(
  '{string} 上傳一份含有負金額交易的完整備份',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    const user = await world.user(userName);
    const content = buildFullBackup({
      ledger: { ledgerId: user.ledgerId },
      transactions: [{
        transactionId: randomUUID(),
        kind: "expense",
        amount: -100,
        title: "損壞交易",
        transactionDate: "2026-11-02",
      }],
    });
    world.backupFile = writeTempFile("negative-amount-backup.json", content);

    world.beforeSnapshot = await world.snapshot(userName);
    const page = await world.pageFor(userName);
    const uploadResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "POST" && url.pathname === "/api/v1/data-imports";
    });
    await page.locator('input[type="file"]').setInputFiles(world.backupFile);
    const response = await uploadResponse;
    assert.equal(response.status(), 422, `損壞備份應被拒絕（${response.status()}）`);
    await settle(page);
  },
);

// T481 `"{使用者}" 上傳一份內含收支 {筆數} 筆、合計 {金額} 的完整備份`
// 建立指定收支數與總額的正式版備份，經檔案選擇器上傳並等待還原預覽。
When(
  /^"([^"]+)" 上傳一份內含收支 (\d+) 筆、合計 ([\d,]+) 的完整備份$/,
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    transactionCountText: string,
    transactionTotalText: string,
  ) => {
    const transactionCount = Number(transactionCountText);
    const transactionTotal = parseAmount(transactionTotalText);
    assert.ok(Number.isSafeInteger(transactionCount) && transactionCount > 0,
      `完整備份收支筆數必須是正整數：${transactionCountText}`);
    assert.ok(Number.isSafeInteger(transactionTotal) && transactionTotal >= transactionCount,
      `完整備份合計必須足以配置 ${transactionCount} 筆正整數收支：${transactionTotalText}`);

    const baseAmount = Math.floor(transactionTotal / transactionCount);
    const remainder = transactionTotal % transactionCount;
    const transactions = Array.from({ length: transactionCount }, (_, index) => ({
      transactionId: randomUUID(),
      kind: "expense",
      amount: baseAmount + (index < remainder ? 1 : 0),
      title: `完整備份收支 ${index + 1}`,
      transactionDate: "2026-11-01",
    }));
    world.backupFile = writeTempFile("full-backup.json", buildFullBackup({ transactions }));

    const page = await world.pageFor(userName);
    world.beforeSnapshot = await world.snapshot(userName);
    const fileInput = page.locator('input[type="file"]');
    await expect(fileInput).toBeAttached();
    const uploadResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "POST" && url.pathname === "/api/v1/data-imports";
    });
    await fileInput.setInputFiles(world.backupFile);
    const response = await uploadResponse;
    assert.equal(response.status(), 201,
      `完整備份預覽上傳失敗（${response.status()}）：${transactionCount} 筆、${transactionTotal} 元`);
    await settle(page);
    await expect(page.getByRole("heading", { name: "還原預覽", exact: true })).toBeVisible();
  },
);

// T482 `預覽顯示收支 {筆數} 筆合計 {金額}、固定支出 {固定數} 項、分期 {分期數} 項、預算 {預算數} 組，以及 {無法辨識數} 項無法辨識的內容`
// 對照預覽摘要的畫面數字與 GET /data-imports 的權威預覽資料。
Then(
  /^預覽顯示收支 (\d+) 筆合計 ([\d,]+)、固定支出 (\d+) 項、分期 (\d+) 項、預算 (\d+) 組，以及 (\d+) 項無法辨識的內容$/,
  async (
    { world }: { world: FrontendWorld },
    transactionCountText: string,
    transactionTotalText: string,
    fixedCountText: string,
    installmentCountText: string,
    budgetCountText: string,
    unrecognizedCountText: string,
  ) => {
    const expected = {
      transactionCount: Number(transactionCountText),
      transactionTotal: parseAmount(transactionTotalText),
      fixedCount: Number(fixedCountText),
      installmentCount: Number(installmentCountText),
      budgetCount: Number(budgetCountText),
      unrecognizedCount: Number(unrecognizedCountText),
    };
    for (const [name, value] of Object.entries(expected)) {
      assert.ok(Number.isSafeInteger(value) && value >= 0, `${name} 必須為非負整數，實際為 ${value}`);
    }

    const page = await world.pageFor(world.currentUserName!);
    const transactionTotal = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 })
      .format(expected.transactionTotal);
    await expect(page.getByText(new RegExp(`收支\\s*${expected.transactionCount}\\s*筆`))).toBeVisible();
    await expect(page.getByText(new RegExp(`合計\\s*NT\\$ ${transactionTotal}`))).toBeVisible();
    await expect(page.getByText(new RegExp(`固定支出\\s*${expected.fixedCount}\\s*項`))).toBeVisible();
    await expect(page.getByText(new RegExp(`分期\\s*${expected.installmentCount}\\s*項`))).toBeVisible();
    await expect(page.getByText(new RegExp(`預算\\s*${expected.budgetCount}\\s*組`))).toBeVisible();
    await expect(page.getByText(new RegExp(`${expected.unrecognizedCount}\\s*項無法辨識`))).toBeVisible();

    const upload = world.lastApiResponse;
    assert.ok(upload?.method === "POST" && new URL(upload.url).pathname === "/api/v1/data-imports",
      "尚未觀察到原型備份預覽上傳回應");
    assert.equal(upload.status, 201, `原型備份預覽應成功：${JSON.stringify(upload.body)}`);
    const importId = upload.body?.importId;
    assert.equal(typeof importId, "string", "預覽上傳回應缺少 importId");
    const response = await world.api<{
      preview?: {
        transactions?: { count?: number; expenseTotal?: number; incomeTotal?: number };
        plans?: Array<{ kind?: string }>;
        budget?: unknown;
        unrecognized?: unknown[];
      };
    }>("GET", `/data-imports/${importId}`);
    assert.equal(response.status, 200, `讀取匯入預覽失敗：${JSON.stringify(response.body)}`);
    const preview = response.body?.preview;
    assert.equal(preview?.transactions?.count, expected.transactionCount, "權威預覽收支筆數不符");
    assert.equal(
      Number(preview?.transactions?.expenseTotal ?? 0) + Number(preview?.transactions?.incomeTotal ?? 0),
      expected.transactionTotal,
      "權威預覽收支合計不符",
    );
    assert.ok(Array.isArray(preview?.plans), "權威預覽缺少計畫清單");
    assert.equal(preview.plans.filter((plan) => plan.kind === "fixed").length, expected.fixedCount,
      "權威預覽固定支出數量不符");
    assert.equal(preview.plans.filter((plan) => plan.kind === "installment").length, expected.installmentCount,
      "權威預覽分期數量不符");
    assert.equal(preview.budget ? 1 : 0, expected.budgetCount, "權威預覽預算組數不符");
    assert.ok(Array.isArray(preview.unrecognized), "權威預覽缺少無法辨識清單");
    assert.equal(preview.unrecognized.length, expected.unrecognizedCount, "權威預覽無法辨識項數不符");
  },
);

// T484 `差異報告列出 {數量} 項無法辨識的內容，並顯示 "{說明}"`
// 對照畫面與預覽權威清單的無法辨識筆數，並確認完成的匯入作業保留原始備份。
Then(
  /^差異報告列出 (\d+) 項無法辨識的內容，並顯示 "([^"]+)"$/,
  async ({ world }: { world: FrontendWorld }, countText: string, explanation: string) => {
    const count = Number(countText);
    assert.ok(Number.isSafeInteger(count) && count >= 0, `無法辨識項數必須是非負整數：${countText}`);

    const page = await world.pageFor(world.currentUserName!);
    await expect(page.getByText(new RegExp(`${count}\\s*項無法辨識(?:的)?內容`))).toBeVisible();
    await expect(page.getByText(explanation, { exact: true })).toBeVisible();

    const confirmation = world.lastApiResponse;
    assert.ok(confirmation, "差異報告後沒有記錄確認匯入的 API 回應");
    assert.equal(confirmation.method, "POST", "差異報告應由確認匯入後的作業提供");
    const path = new URL(confirmation.url).pathname;
    const match = path.match(/^\/api\/v1\/data-imports\/([^/]+)\/confirm$/);
    assert.ok(match, `最後一筆 API 回應應為確認匯入：${path}`);
    assert.equal(confirmation.status, 200, `確認匯入失敗：${JSON.stringify(confirmation.body)}`);

    const importId = match[1]!;
    const user = await world.user();
    const response = await world.api<{
      status?: string;
      preview?: { unrecognized?: unknown[] };
    }>("GET", `/data-imports/${importId}`);
    assert.equal(response.status, 200, `讀取匯入作業失敗：${JSON.stringify(response.body)}`);
    assert.equal(response.body?.status, "completed", "匯入作業應已完成");
    assert.ok(Array.isArray(response.body?.preview?.unrecognized), "匯入作業缺少權威無法辨識清單");
    assert.equal(response.body.preview.unrecognized.length, count, "權威無法辨識項數不符");

    const stored = await query<{ original_content: unknown }>(
      `SELECT original_content
         FROM data_imports
        WHERE import_id = $1::uuid AND ledger_id = $2::uuid AND kind = 'prototype' AND status = 'completed'`,
      [importId, user.ledgerId],
    );
    assert.equal(stored.length, 1, "已完成匯入作業應保留一筆原型備份");
    assert.ok(world.backupFile, "測試未準備原型備份檔");
    assert.deepEqual(
      stored[0]!.original_content,
      JSON.parse(readFileSync(world.backupFile, "utf8")),
      "匯入作業保存的原始備份內容應與上傳檔案一致",
    );
  },
);

// T486 `畫面回到 "{頁面}"`
// 驗證取消預覽後回到指定頁面的網址與可存取標題。
Then(
  '畫面回到 {string}',
  async ({ world }: { world: FrontendWorld }, pageName: string) => {
    const path = PAGE_PATHS[pageName];
    if (!path) throw new Error(`不支援的頁面「${pageName}」`);

    const page = await world.pageFor(world.currentUserName!);
    await page.waitForURL((url) => url.pathname === path);
    assert.equal(new URL(page.url()).pathname, path, `畫面網址應回到 ${pageName}`);
    await expect(page.getByRole("heading", { name: pageName, exact: true })).toBeVisible();
  },
);

// T487 `預覽醒目提示 "{提示}"`
// 確認完整備份預覽以警示樣式提示取代範圍，並與上傳預覽 API 的權威筆數一致。
Then(
  '預覽醒目提示 {string}',
  async ({ world }: { world: FrontendWorld }, hint: string) => {
    const expectedCountMatch = hint.match(/現有的\s*([\d,]+)\s*筆收支/);
    assert.ok(expectedCountMatch, `取代提示未包含現有收支筆數：${hint}`);
    const expectedCount = parseAmount(expectedCountMatch[1]!);

    const page = await world.pageFor(world.currentUserName!);
    const warning = page.getByRole('status').filter({ hasText: hint });
    await expect(warning).toBeVisible();
    // 提示色底 --color-notice-soft（淺色 #f1e8dc）。
    await expect(warning).toHaveCSS('background-color', 'rgb(241, 232, 220)');

    const response = world.lastApiResponse;
    assert.ok(response, '上傳完整備份後沒有記錄預覽 API 回應');
    assert.equal(response.method, 'POST', '完整備份預覽應來自 POST /data-imports');
    assert.equal(new URL(response.url).pathname, '/api/v1/data-imports', '最後 API 回應應為完整備份預覽');
    assert.equal(response.status, 201, `完整備份預覽失敗（${response.status}）`);
    assert.equal(response.body?.preview?.replaceSummary?.transactions, expectedCount,
      '預覽權威將被取代的收支筆數與提示不符');
    assert.equal(response.body?.preview?.replaceSummary?.message, hint,
      '預覽權威提示文字與畫面不符');
  },
);

// T488 `確認按鈕文字為 "{文字}"`
// 以可存取名稱精確驗證完整備份還原的確認按鈕。
Then(
  '確認按鈕文字為 {string}',
  async ({ world }: { world: FrontendWorld }, label: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const confirmButton = page.getByRole("button", { name: label, exact: true });
    await expect(confirmButton).toBeVisible();
  },
);

// T489 `瀏覽器下載一份備份檔，內容與帳本一致`
// 檢查瀏覽器下載的正式備份格式，並以 GET /records 的收支筆數與合計核對內容。
Then(
  "瀏覽器下載一份備份檔，內容與帳本一致",
  async ({ world }: { world: FrontendWorld }) => {
    const download = world.downloads.at(-1);
    assert.ok(download, "點選匯出完整備份後沒有觸發瀏覽器下載");
    assert.match(download.suggestedFilename(), /^personal-ledger-backup-\d{4}-\d{2}-\d{2}\.json$/,
      "完整備份下載檔名或副檔名不符");

    const filePath = await download.path();
    assert.ok(filePath, "瀏覽器沒有保存下載檔案");
    const backup: {
      format?: string;
      transactions?: Array<{ amount?: number }>;
    } = JSON.parse(await readFile(filePath, "utf8"));
    assert.equal(backup.format, "personal-ledger-backup", "下載檔不是正式版完整備份格式");
    assert.ok(Array.isArray(backup.transactions), "完整備份缺少收支清單");

    const records = await world.api<{
      items?: Array<{ transaction?: { amount?: number } }>;
      count?: number;
      totals?: { expense?: number; income?: number };
    }>("GET", "/records", { query: { month: "2026-10" } });
    assert.equal(records.status, 200,
      `讀取帳本收支失敗（${records.status}）：${JSON.stringify(records.body)}`);
    const recordItems = records.body?.items;
    assert.ok(Array.isArray(recordItems), "GET /records 缺少收支清單");
    assert.equal(backup.transactions.length, records.body?.count,
      "備份收支筆數與 GET /records 不一致");
    const backupTotal = backup.transactions.reduce((sum, item) => sum + Number(item.amount ?? 0), 0);
    const recordsTotal = recordItems.reduce((sum, item) => sum + Number(item.transaction?.amount ?? 0), 0);
    assert.equal(backupTotal, recordsTotal, "備份收支合計與 GET /records 不一致");
    assert.equal(records.body?.totals?.expense, recordsTotal,
      "GET /records 支出權威合計與收支清單不一致");
    assert.equal(records.body?.totals?.income, 0, "測試帳本應沒有收入");
  },
);

// 2026-11-06 資料匯入頁改版補上的情境。
When('{string} 勾選不匯入固定支出與分期，並選好預算月份後確認匯入', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const importPage = new DataImportPage(page);
  await importPage.saveChoice(() => selectMantineMonth(page, importPage.budgetMonthInput, "2026-10"));
  for (const group of await page.locator(".import-plan").all()) {
    await importPage.saveChoice(() => group.getByRole("checkbox", { name: "不匯入這一項" }).check());
  }
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/confirm$/.test(new URL(response.url()).pathname));
  await page.getByRole("button", { name: "確認匯入", exact: true }).click();
  assert.equal((await saved).status(), 200, "確認匯入應成功");
  await settle(page);
});

Then('匯入完成，帳上沒有固定支出與分期計畫', async ({ world }: { world: FrontendWorld }) => {
  await expect(world.page.getByRole("heading", { name: "匯入完成", exact: true })).toBeVisible();
  const board = await world.api<{ plans?: unknown[] }>("GET", "/plans", {}, world.currentUserName!);
  assert.equal(board.body.plans?.length, 0, "不應建立任何計畫");
});

When('{string} 按取代並還原，在確認面板取消', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  world.beforeSnapshot = await world.snapshot(userName);
  await page.getByRole("button", { name: "取代並還原", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("還原後無法復原", { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

Then('畫面仍在還原預覽', async ({ world }: { world: FrontendWorld }) => {
  await expect(world.page.getByRole("heading", { name: "還原預覽", exact: true })).toBeVisible();
});

When('{string} 按取代並還原並確認', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.getByRole("button", { name: "取代並還原", exact: true }).click();
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/confirm$/.test(new URL(response.url()).pathname));
  await page.getByRole("dialog").getByRole("button", { name: "確認取代", exact: true }).click();
  const restored = await saved;
  assert.equal(restored.status(), 200, `還原應成功：${await restored.text()}`);
  await settle(page);
});

Then('還原完成，帳本有 {int} 筆收支', async ({ world }: { world: FrontendWorld }, count: number) => {
  await expect(world.page.getByRole("heading", { name: "還原完成", exact: true })).toBeVisible();
  const records = await world.api<{ count?: number }>("GET", "/records?recordType=expense", {}, world.currentUserName!);
  const incomes = await world.api<{ count?: number }>("GET", "/records?recordType=income", {}, world.currentUserName!);
  assert.ok(records.status === 200 && incomes.status === 200, "讀取紀錄失敗");
  assert.equal((records.body.count ?? 0) + (incomes.body.count ?? 0), count, "還原後的收支筆數不符");
  await expect(world.page.getByRole("region", { name: "差異報告" }).getByRole("row").filter({ hasText: "收支筆數" })).toContainText(String(count));
});

When('{string} 確認還原，遇到連線失敗後再按一次', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  let lost = false;
  await page.route(/\/api\/v1\/data-imports\/[^/]+\/confirm$/, async (route) => {
    if (lost) { await route.fallback(); return; }
    lost = true;
    await route.fetch();
    await route.abort("connectionfailed");
  });
  await page.getByRole("button", { name: "取代並還原", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "確認取代", exact: true }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "連線失敗" })).toBeVisible();
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && /\/confirm$/.test(new URL(response.url()).pathname));
  await dialog.getByRole("button", { name: "確認取代", exact: true }).click();
  assert.equal((await saved).status(), 200, "重按應回傳前次結果");
  await settle(page);
});

Given('{string} 匯出備份後又記了一筆，並正在這份備份的還原預覽', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const backup = await world.api<Record<string, unknown>>("GET", "/backup", {}, userName);
  assert.equal(backup.status, 200, "匯出備份失敗");
  const filePath = writeTempFile("round-trip-backup.json", JSON.stringify(backup.body));
  const settings = await world.api<{ categories: Array<{ categoryId: string; kind: string; archived: boolean }>; paymentSources: Array<{ paymentSourceId: string; archived: boolean }> }>("GET", "/settings", {}, userName);
  const category = settings.body.categories.find((item) => item.kind === "expense" && !item.archived);
  const paymentSource = settings.body.paymentSources.find((item) => !item.archived);
  const extra = await world.api("POST", "/transactions", { body: { kind: "expense", title: "備份後才記的", amount: 77, transactionDate: "2026-11-20", categoryId: category?.categoryId, paymentMethod: "cash", paymentSourceId: paymentSource?.paymentSourceId } }, userName);
  assert.equal(extra.status, 201, `多記一筆失敗：${JSON.stringify(extra.body)}`);
  const page = await world.pageFor(userName);
  await page.goto("/settings/import?kind=full_backup");
  await settle(page);
  await page.locator('input[type="file"]').setInputFiles(filePath);
  await expect(page.getByRole("heading", { name: "還原預覽", exact: true })).toBeVisible();
});
