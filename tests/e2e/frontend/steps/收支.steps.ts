// 權威 DSL：specs/truth/features/frontend/收支/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { testEndpointAt } from "../../shared/http";
import { Given, Then, When } from "../support/fixtures";
import { expandEntryDetails, selectMantineDate, selectMantineOption } from "../support/mantine-controls";
import { categoryFromPath, categoryIdOf, expenseCategories, type SettingsCategory } from "../support/categories";
import { apiRequestCount, settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

// T335：只填入支出必填欄位，等待新增交易 API 完成並回寫交易識別資料。
When(
  '{string} 在記帳表單只填入支出 {string} {int}、記帳日期 {date} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number, date: string) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });
    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);

    await form.getByLabel("金額（元）", { exact: true }).fill(String(amount));
    await form.getByLabel("項目", { exact: true }).fill(title);
    await expandEntryDetails(form);
    await selectMantineDate(page, form, "日期", date);

    const saved = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "POST"
        && url.pathname === "/api/v1/transactions";
    });
    await form.getByRole("button", { name: "儲存", exact: true }).click();
    const response = await saved;
    assert.equal(response.status(), 201, `新增支出「${title}」失敗（${response.status()}）`);
    const body = await response.json() as { transactionId?: string; version?: number };
    assert.ok(body.transactionId, `新增支出「${title}」的回應缺少 transactionId`);
    await settle(page);
    world.transactions[title] = { id: body.transactionId, version: body.version };
  },
);

// T348：確認代墊表單差額提示正確，且輸入期間沒有送出 API 請求。
Then(
  '代墊表單顯示 {string}',
  async ({ world }: { world: FrontendWorld }, hint: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    await form.getByText(hint, { exact: true }).waitFor({ state: "visible" });
    assert.equal(
      apiRequestCount(page),
      world.memo["splitFormRequestCount"],
      "尚未儲存的代墊表單輸入不應送出 API 請求",
    );
  },
);

// T336：展開支出分類選單，等待分類選項清單可見。
When(
  "{string} 展開記帳表單的分類選單",
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });
    await form.getByRole("radiogroup", { name: "分類", exact: true }).waitFor({ state: "visible" });
  },
);

// T333：啟用測試伺服器一次性故障注入，供後續保存操作驗證可恢復錯誤。
Given("系統下一次保存會暫時失敗", async ({ world }: { world: FrontendWorld }) => {
  const response = await testEndpointAt(world.baseUrl, "PUT", "fault");
  assert.equal(response.status, 200, `啟用暫時性保存故障失敗（${response.status}）`);
  assert.deepEqual(await response.json(), { armed: true }, "測試伺服器應回報已啟用一次性故障注入");
});

// T334：為另一位使用者建立隔離的已登入 browser context。
Given(
  '使用者 {string} 已登入',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    await world.openContext(userName);
  },
);

// T326：沿用同名、未封存的支出分類（含子類別）與付款來源，沒有才建立，再設定帳本記帳預設值。
Given(
  "{string} 的記帳預設值為支出分類 {string}、付款來源 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, categoryName: string, sourceName: string) => {
    const before = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(before.status, 200, `讀取「${userName}」帳本設定失敗（${before.status}）`);

    let categoryId = before.body.categories?.find((item) => item.kind === "expense" && !item.archived && item.name === categoryName)?.categoryId;
    if (!categoryId) {
      const category = await world.api<{ categoryId?: string }>("POST", "/categories", {
        body: { name: categoryName, kind: "expense" },
      }, userName);
      assert.equal(category.status, 201, `建立支出分類「${categoryName}」失敗（${category.status}）`);
      categoryId = category.body.categoryId;
    }
    assert.ok(categoryId, `找不到支出分類「${categoryName}」`);

    let paymentSourceId = before.body.paymentSources?.find((item) => !item.archived && item.name === sourceName)?.paymentSourceId;
    if (!paymentSourceId) {
      const source = await world.api<{ paymentSourceId?: string }>("POST", "/payment-sources", {
        body: { name: sourceName, sourceType: sourceName.includes("現金") ? "cash" : "credit_card" },
      }, userName);
      assert.equal(source.status, 201, `建立付款來源「${sourceName}」失敗（${source.status}）`);
      paymentSourceId = source.body.paymentSourceId;
    }
    assert.ok(paymentSourceId, `找不到付款來源「${sourceName}」`);

    const settings = await world.api<{ ledgerVersion?: number }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取「${userName}」帳本設定失敗（${settings.status}）`);
    assert.ok(settings.body.ledgerVersion, `「${userName}」帳本設定缺少 ledgerVersion`);

    const defaults = await world.api("PUT", "/ledger/defaults", {
      body: {
        defaultCategoryId: categoryId,
        defaultPaymentMethod: sourceName.includes("現金") ? "cash" : "credit_card",
        defaultPaymentSourceId: paymentSourceId,
      },
      ifMatch: settings.body.ledgerVersion,
    }, userName);
    assert.equal(defaults.status, 200, `設定「${userName}」記帳預設值失敗（${defaults.status}）`);
  },
);

// T329：進入已建立交易的明細頁，等待權威資料與畫面載入完成。
Given(
  "{string} 正在 {string} 的明細頁",
  async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);

    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const detailPath = `/records/${transaction.id}`;
    const transactionLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/transactions/${transaction.id}`
        && response.status() === 200;
    });
    await page.goto(detailPath);
    await transactionLoaded;
    await settle(page);
  },
);

// T330：先載入舊版本，再由另一個 API session 更新金額，最後以頁面舊版本儲存以重現衝突。
Given(
  "{string} 正在 {string} 的明細頁，且剛因版本衝突儲存失敗",
  async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);

    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const detailPath = `/records/${transaction.id}`;
    const transactionLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/transactions/${transaction.id}`
        && response.status() === 200;
    });
    await page.goto(detailPath);
    await transactionLoaded;
    await settle(page);

    const current = await world.api<{ amount?: number; version?: number }>("GET", `/transactions/${transaction.id}`, {}, userName);
    assert.equal(current.status, 200, `讀取「${title}」目前版本失敗（${current.status}）`);
    assert.ok(Number.isInteger(current.body.version), `「${title}」回應缺少 version`);
    const changedElsewhere = await world.api("PATCH", `/transactions/${transaction.id}`, {
      body: { amount: 280 },
      ifMatch: current.body.version,
    }, userName);
    assert.equal(changedElsewhere.status, 200, `由另一入口修改「${title}」為 280 失敗（${changedElsewhere.status}）`);
    const authoritative = await world.api<{ amount?: number; version?: number }>("GET", `/transactions/${transaction.id}`, {}, userName);
    assert.equal(authoritative.status, 200, `確認「${title}」最新狀態失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.amount, 280, `「${title}」應已由另一入口更新為 280`);
    assert.ok(authoritative.body.version! > current.body.version!, `「${title}」版本應因另一入口修改而遞增`);

    await page.getByRole("button", { name: "修改", exact: true }).click();
    await page.getByLabel("金額", { exact: true }).fill("300");
    const saveResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "PATCH"
        && url.pathname === `/api/v1/transactions/${transaction.id}`
        && response.status() === 409;
    });
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await saveResponse;
    await page.getByText("資料已被其他入口更新", { exact: false }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "重新載入", exact: true }).waitFor({ state: "visible" });
  },
);

// T327：建立支出分類清單，並封存指定分類。
Given(
  "{string} 的支出分類為 {string}，其中 {string} 已封存",
  async ({ world }: { world: FrontendWorld }, userName: string, categoryList: string, archivedName: string) => {
    const categoryNames = categoryList.split("、").map((name) => name.trim()).filter(Boolean);
    assert.ok(categoryNames.length > 0, "支出分類清單不可為空");
    assert.ok(categoryNames.includes(archivedName), `封存分類「${archivedName}」必須出現在支出分類清單中`);

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean; version: number }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取「${userName}」分類失敗（${settings.status}）`);
    const categories = [...(settings.body.categories ?? [])];
    const selectedIds = new Set<string>();

    for (const categoryName of categoryNames) {
      const existing = categories.find((item) => item.kind === "expense" && item.name === categoryName
        && (categoryName === archivedName || !item.archived));
      if (existing) {
        selectedIds.add(existing.categoryId);
      } else {
        const created = await world.api<{ categoryId?: string; name?: string; kind?: string; archived?: boolean; version?: number }>("POST", "/categories", {
          body: { name: categoryName, kind: "expense" },
        }, userName);
        assert.equal(created.status, 201, `建立支出分類「${categoryName}」失敗（${created.status}）`);
        assert.ok(created.body.categoryId, `建立支出分類「${categoryName}」的回應缺少 categoryId`);
        categories.push({
          categoryId: created.body.categoryId!, name: created.body.name!, kind: created.body.kind!,
          archived: created.body.archived ?? false, version: created.body.version!,
        });
        selectedIds.add(created.body.categoryId!);
      }
    }

    for (const category of categories.filter((item) => item.kind === "expense" && !item.archived)) {
      if (selectedIds.has(category.categoryId) && category.name !== archivedName) continue;
      const archived = await world.api("POST", `/categories/${category.categoryId}/archive`, {
        ifMatch: category.version,
      }, userName);
      assert.equal(archived.status, 200, `封存支出分類「${category.name}」失敗（${archived.status}）`);
    }
  },
);

// T328：以單列合成 CSV 建立已確認帳單，再將指定帳單列補記為支出。
Given(
  "{string} 有一筆由 {string} 帳單 {string} 這一列補記的支出 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, sourceName: string, description: string, title: string) => {
    const source = await world.api<{ paymentSourceId?: string }>("POST", "/payment-sources", {
      body: { name: sourceName, sourceType: sourceName.includes("現金") ? "cash" : "credit_card" },
    }, userName);
    assert.equal(source.status, 201, `建立付款來源「${sourceName}」失敗（${source.status}）`);
    assert.ok(source.body.paymentSourceId, `建立付款來源「${sourceName}」的回應缺少 paymentSourceId`);

    const form = new FormData();
    form.set("paymentSourceId", source.body.paymentSourceId);
    form.set("columnMapping", JSON.stringify({ date: "交易日", amount: "消費金額", description: "商店" }));
    form.set("file", new Blob([`交易日,消費金額,商店\n2026-10-15,450,${description}\n`], { type: "text/csv" }), `${sourceName}-帳單.csv`);
    const uploaded = await world.api<{ batchId?: string }>("POST", "/statement-imports", { rawBody: form }, userName);
    assert.equal(uploaded.status, 201, `上傳「${sourceName}」帳單失敗（${uploaded.status}）`);
    assert.ok(uploaded.body.batchId, `上傳「${sourceName}」帳單的回應缺少 batchId`);

    const confirmed = await world.api<{ rows?: Array<{ rowId: string; description: string }> }>(
      "POST",
      `/statement-imports/${uploaded.body.batchId}/confirm`,
      {},
      userName,
    );
    assert.equal(confirmed.status, 200, `確認「${sourceName}」帳單失敗（${confirmed.status}）`);
    const row = confirmed.body.rows?.find((candidate) => candidate.description === description);
    assert.ok(row, `確認後找不到帳單列「${description}」`);

    const category = await world.api<{ categoryId?: string }>("POST", "/categories", {
      body: { name: "書籍", kind: "expense" },
    }, userName);
    assert.equal(category.status, 201, `建立支出分類「書籍」失敗（${category.status}）`);
    assert.ok(category.body.categoryId, "建立支出分類「書籍」的回應缺少 categoryId");

    const backfilled = await world.api<{ transaction?: { transactionId?: string; version?: number } }>(
      "POST",
      `/statement-imports/${uploaded.body.batchId}/rows/${row.rowId}/backfill`,
      { body: { categoryId: category.body.categoryId, title } },
      userName,
    );
    assert.equal(backfilled.status, 201, `補記帳單列「${description}」失敗（${backfilled.status}）`);
    const transactionId = backfilled.body.transaction?.transactionId;
    assert.ok(transactionId, `補記帳單列「${description}」的回應缺少 transactionId`);

    const storedBatch = await world.api<{ rows?: Array<{ rowId: string; status: string; transactionId?: string }> }>(
      "GET",
      `/statement-imports/${uploaded.body.batchId}`,
      {},
      userName,
    );
    assert.equal(storedBatch.status, 200, `重新讀取「${sourceName}」帳單失敗（${storedBatch.status}）`);
    const storedRow = storedBatch.body.rows?.find((candidate) => candidate.rowId === row.rowId);
    assert.equal(storedRow?.status, "backfilled", `帳單列「${description}」應為 backfilled`);
    assert.equal(storedRow?.transactionId, transactionId, `帳單列「${description}」應指向補記支出`);

    world.transactions[title] = { id: transactionId, version: backfilled.body.transaction?.version };
    world.imports[description] = { id: uploaded.body.batchId };
  },
);

// T331：開啟交易刪除確認面板，並等待影響清單載入。
Given(
  "{string} 正在 {string} 的刪除確認面板",
  async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);

    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const transactionLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/transactions/${transaction.id}`
        && response.status() === 200;
    });
    await page.goto(`/records/${transaction.id}`);
    await transactionLoaded;
    await settle(page);

    const impactLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "POST"
        && url.pathname === "/api/v1/change-impact";
    });
    await page.getByRole("button", { name: "刪除", exact: true }).click();
    const impactResponse = await impactLoaded;
    assert.equal(impactResponse.status(), 200, `載入「${title}」刪除影響失敗（${impactResponse.status()}）`);
    const impact = await impactResponse.json() as {
      effects?: Array<{ message: string }>;
      blockingReasons?: Array<{ message: string }>;
    };
    world.memo["changeImpact"] = impact;

    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ state: "visible" });
    const messages = [
      ...(impact.effects ?? []).map(({ message }) => message),
      ...(impact.blockingReasons ?? []).map(({ message }) => message),
    ];
    assert.ok(messages.length > 0, `「${title}」刪除影響回應未提供影響或阻擋說明`);
    for (const message of messages) {
      await dialog.getByText(message, { exact: true }).waitFor({ state: "visible" });
    }
  },
);

// T355：核對刪除確認面板提示與 change-impact 權威回應一致，且可確認刪除。
Then(
  '確認面板提示 {string}',
  async ({ world }: { world: FrontendWorld }, expectedImpact: string) => {
    assert.ok(world.currentUserName, "目前沒有已載入刪除確認面板的使用者");
    const page = world.page;
    const dialog = page.getByRole("dialog");
    await dialog.waitFor({ state: "visible" });
    await dialog.getByText(expectedImpact, { exact: true }).waitFor({ state: "visible" });
    assert.equal(await dialog.getByRole("button", { name: "確認刪除", exact: true }).isEnabled(), true,
      "有可處理的刪除影響時，確認刪除應可點選");

    const impact = (world.memo["changeImpact"] ?? world.lastApiResponse?.body) as { effects?: Array<{ message: string }> } | undefined;
    assert.ok(impact, "刪除確認面板缺少 change-impact 權威回應");
    assert.ok(impact.effects?.some(({ message }) => message === expectedImpact),
      `change-impact effects 未包含「${expectedImpact}」`);
  },
);

// T332：以同帳號的 API session 更新交易，讓已載入的明細頁保留舊版本。
Given(
  '另一個入口已把 {string} 改為 {int}',
  async ({ world }: { world: FrontendWorld }, title: string, amount: number) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
    assert.ok(Number.isInteger(transaction.version), `「${title}」的頁面版本未記錄`);

    assert.ok(world.currentUserName, "目前沒有已載入交易明細頁的使用者");
    const page = world.page;
    assert.equal(new URL(page.url()).pathname, `/records/${transaction.id}`, `「${title}」明細頁尚未載入`);
    const pageVersion = transaction.version!;
    const update = await world.api<{ version?: number }>("PATCH", `/transactions/${transaction.id}`, {
      body: { amount },
      ifMatch: pageVersion,
    }, world.currentUserName);
    assert.equal(update.status, 200, `由另一入口將「${title}」改為 ${amount} 失敗（${update.status}）`);

    const authoritative = await world.api<{ amount?: number; version?: number }>(
      "GET",
      `/transactions/${transaction.id}`,
      {},
      world.currentUserName,
    );
    assert.equal(authoritative.status, 200, `確認「${title}」最新狀態失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.amount, amount, `「${title}」權威金額應為 ${amount}`);
    assert.ok(Number.isInteger(authoritative.body.version), `「${title}」回應缺少 version`);
    assert.ok(authoritative.body.version! > pageVersion, `「${title}」版本應因另一入口修改而遞增`);
    assert.equal(transaction.version, pageVersion, `「${title}」明細頁應保留修改前的版本`);
  },
);

// T337：填入代墊付款與分攤金額，不儲存，等待差額提示更新。
When(
  "{string} 在代墊表單填入付款合計 {int}、分攤自己 {int}、{string} {int}、{string} {int}，尚未儲存",
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    paymentTotal: number,
    selfShare: number,
    firstPerson: string,
    firstShare: number,
    secondPerson: string,
    secondShare: number,
  ) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });
    world.memo["splitFormRequestCount"] = apiRequestCount(page);

    await form.getByLabel("付款合計（元）", { exact: true }).fill(String(paymentTotal));
    await form.getByLabel("自己分攤（元）", { exact: true }).fill(String(selfShare));

    const addPerson = form.getByRole("button", { name: "新增對象", exact: true });
    const rows = form.locator(".split-share-row");
    await rows.first().getByPlaceholder("姓名或稱呼", { exact: true }).fill(firstPerson);
    await rows.first().getByPlaceholder("分攤金額", { exact: true }).fill(String(firstShare));
    await addPerson.click();
    await rows.nth(1).waitFor({ state: "visible" });
    await rows.nth(1).getByPlaceholder("姓名或稱呼", { exact: true }).fill(secondPerson);
    await rows.nth(1).getByPlaceholder("分攤金額", { exact: true }).fill(String(secondShare));

    const difference = paymentTotal - selfShare - firstShare - secondShare;
    const hint = difference >= 0 ? `還差 $${difference.toLocaleString("en-US")}` : `超出 $${Math.abs(difference).toLocaleString("en-US")}`;
    await form.getByText(hint, { exact: false }).waitFor({ state: "visible" });
  },
);

// T338：填入代墊付款與分攤金額並儲存，等待新增分攤 API 完成。
When(
  "{string} 在代墊表單填入付款合計 {int}、分攤自己 {int}、{string} {int}、{string} {int} 並儲存",
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    paymentTotal: number,
    selfShare: number,
    firstPerson: string,
    firstShare: number,
    secondPerson: string,
    secondShare: number,
  ) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });
    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);

    await form.getByLabel("項目", { exact: true }).fill("火鍋");
    await form.getByLabel("付款合計（元）", { exact: true }).fill(String(paymentTotal));
    await form.getByLabel("自己分攤（元）", { exact: true }).fill(String(selfShare));

    const addPerson = form.getByRole("button", { name: "新增對象", exact: true });
    const rows = form.locator(".split-share-row");
    await rows.first().getByPlaceholder("姓名或稱呼", { exact: true }).fill(firstPerson);
    await rows.first().getByPlaceholder("分攤金額", { exact: true }).fill(String(firstShare));
    await addPerson.click();
    await rows.nth(1).waitFor({ state: "visible" });
    await rows.nth(1).getByPlaceholder("姓名或稱呼", { exact: true }).fill(secondPerson);
    await rows.nth(1).getByPlaceholder("分攤金額", { exact: true }).fill(String(secondShare));

    const saved = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "POST"
        && url.pathname === "/api/v1/split-payments";
    });
    await form.getByRole("button", { name: "儲存", exact: true }).click();
    await saved;
    await settle(page);
    assert.equal(world.lastApiResponse?.method, "POST", "代墊表單儲存後應記錄 API 回應");
    assert.equal(new URL(world.lastApiResponse!.url).pathname, "/api/v1/split-payments");
  },
);

// T339：原樣輸入金額字串並離開欄位，等待欄位驗證訊息更新。
When(
  '{string} 在記帳表單的金額輸入 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, amountString: string) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });
    world.memo["amountFieldRequestCount"] = apiRequestCount(page);

    const amountField = form.getByLabel("金額（元）", { exact: true });
    await amountField.fill(amountString);
    await amountField.press("Tab");
    await form.getByText("金額需為大於 0 的整數元", { exact: true }).waitFor({ state: "visible" });
  },
);

// T340：從所有紀錄中開啟指定交易的明細，等待該交易的權威資料載入。
When(
  '{string} 開啟 {string} 的明細頁',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);

    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.goto("/records");
    await settle(page);

    const row = page.locator(".record-row").filter({ has: page.getByText(title, { exact: true }) });
    await row.waitFor({ state: "visible" });
    const loaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/transactions/${transaction.id}`
        && response.status() === 200;
    });
    await row.getByRole("link", { name: title, exact: true }).click();
    await loaded;
    await settle(page);
  },
);

// T341：在目前代墊付款明細點選指定對象，等待對應往來明細載入。
When(
  '{string} 點選 {string} 的代墊',
  async ({ world }: { world: FrontendWorld }, userName: string, counterpartyName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const currentPath = new URL(page.url()).pathname;
    const transactionId = currentPath.match(/^\/records\/([^/]+)$/)?.[1];
    assert.ok(transactionId, `目前頁面不是交易明細頁：${currentPath}`);

    const transaction = await world.api<{
      kind?: string;
      shares?: Array<{ debtId: string; counterparty: { name: string } }>;
    }>("GET", `/transactions/${transactionId}`, {}, userName);
    assert.equal(transaction.status, 200, `讀取目前交易明細失敗（${transaction.status}）`);
    assert.equal(transaction.body.kind, "split_payment", "目前交易不是代墊付款");
    const share = transaction.body.shares?.find((item) => item.counterparty.name === counterpartyName);
    assert.ok(share, `目前代墊付款沒有對象「${counterpartyName}」`);

    const debtLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/debts/${share.debtId}`
        && response.status() === 200;
    });
    const navigated = page.waitForURL((url) => url.pathname === `/balances/${share.debtId}`);
    await page.getByText(counterpartyName, { exact: true }).click();
    await Promise.all([debtLoaded, navigated]);
    await settle(page);
  },
);

// T342：在目前代墊付款明細整組修改分攤並儲存，等待 PUT 回應完成。
When(
  '{string} 把分攤改為自己 {int}、{string} {int} 並儲存',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    selfShare: number,
    counterpartyName: string,
    counterpartyShare: number,
  ) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const currentPath = new URL(page.url()).pathname;
    const transactionId = currentPath.match(/^\/records\/([^/]+)$/)?.[1];
    assert.ok(transactionId, `目前頁面不是交易明細頁：${currentPath}`);
    world.beforeSnapshot = await world.snapshot(userName);

    await page.getByRole("button", { name: "修改分攤", exact: true }).click();
    await page.getByLabel("自己分攤", { exact: true }).fill(String(selfShare));
    await page.getByLabel(counterpartyName, { exact: false }).fill(String(counterpartyShare));

    const saved = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "PUT"
        && url.pathname === `/api/v1/split-payments/${transactionId}`;
    });
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await saved;
    await settle(page);
    assert.equal(world.lastApiResponse?.method, "PUT", "整組修改分攤後應記錄 PUT API 回應");
    assert.equal(
      new URL(world.lastApiResponse!.url).pathname,
      `/api/v1/split-payments/${transactionId}`,
      "整組修改分攤應回寫目前交易的 API 回應",
    );
  },
);

// T343：在目前交易明細頁修改金額並儲存，等待 PATCH 回應完成。
When(
  '{string} 把金額改為 {int} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const currentPath = new URL(page.url()).pathname;
    const transactionId = currentPath.match(/^\/records\/([^/]+)$/)?.[1];
    assert.ok(transactionId, `目前頁面不是交易明細頁：${currentPath}`);

    await page.getByRole("button", { name: "修改", exact: true }).click();
    await page.getByLabel("金額", { exact: true }).fill(String(amount));

    const saved = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "PATCH"
        && url.pathname === `/api/v1/transactions/${transactionId}`;
    });
    await page.getByRole("button", { name: "儲存", exact: true }).click();
    await saved;
    await settle(page);
    assert.equal(world.lastApiResponse?.method, "PATCH", "修改交易金額後應記錄 PATCH API 回應");
    assert.equal(
      new URL(world.lastApiResponse!.url).pathname,
      `/api/v1/transactions/${transactionId}`,
      "修改交易金額應回寫目前交易的 API 回應",
    );
  },
);

// T344：以另一位使用者的登入 context 直接開啟交易明細網址，等待 API 權限結果。
When(
  '{string} 以網址開啟 {string} 的 {string} 明細頁',
  async ({ world }: { world: FrontendWorld }, userName: string, ownerName: string, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
    assert.notEqual(userName, ownerName, `網址存取情境中的使用者「${userName}」必須不同於擁有者「${ownerName}」`);

    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);
    const page = await world.pageFor(userName);
    const loaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/transactions/${transaction.id}`;
    });
    await page.goto(`/records/${transaction.id}`);
    await loaded;
    await settle(page);
  },
);

// T345：確認明細頁顯示建立時帶入的分類與付款來源，並核對交易 API 權威資料。
Then(
  '{string} 的明細頁顯示分類 {string}、付款來源 {string}',
  async (
    { world }: { world: FrontendWorld },
    title: string,
    categoryName: string,
    paymentSourceName: string,
  ) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易`);
    assert.ok(world.currentUserName, "目前沒有已載入交易明細頁的使用者");
    const page = world.page;
    const detailLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/transactions/${transaction.id}`
        && response.status() === 200;
    });
    await page.goto(`/records/${transaction.id}`);
    await detailLoaded;

    await page.getByText(categoryName, { exact: true }).waitFor({ state: "visible" });
    await page.getByText(paymentSourceName, { exact: true }).waitFor({ state: "visible" });

    const authoritative = await world.api<{
      category?: { name: string } | null;
      paymentSource?: { name: string } | null;
    }>("GET", `/transactions/${transaction.id}`, {}, world.currentUserName);
    assert.equal(authoritative.status, 200, `讀取「${title}」權威明細失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.category?.name, categoryName, `「${title}」權威分類應為「${categoryName}」`);
    assert.equal(authoritative.body.paymentSource?.name, paymentSourceName, `「${title}」權威付款來源應為「${paymentSourceName}」`);
  },
);

// T346：確認分類選單只呈現指定清單，並以設定 API 核對清單外支出分類已封存。
Then(
  '分類選單只列出 {string}',
  async ({ world }: { world: FrontendWorld }, categoryList: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const expectedNames = categoryList.split("、").map((name) => name.trim()).filter(Boolean);
    assert.ok(expectedNames.length > 0, "分類清單不可為空");

    const grid = world.page.locator('[aria-label="記一筆"]').getByRole("radiogroup", { name: "分類", exact: true });
    await grid.waitFor({ state: "visible" });
    const visibleNames = (await grid.getByRole("radio").allTextContents())
      .map((name) => name.trim())
      .filter((name) => name !== "" && name !== "選擇分類");
    assert.deepEqual(
      [...visibleNames].sort(),
      [...expectedNames].sort(),
      "分類選單的選項應恰好等於指定的未封存分類清單",
    );

    const settings = await world.api<{
      categories?: Array<{ name: string; kind: string; archived: boolean }>;
    }>("GET", "/settings", {}, world.currentUserName);
    assert.equal(settings.status, 200, `讀取帳本分類設定失敗（${settings.status}）`);
    const excludedExpenseCategories = (settings.body.categories ?? [])
      .filter((item) => item.kind === "expense" && !expectedNames.includes(item.name));
    assert.ok(excludedExpenseCategories.length > 0, "設定 API 應包含選單外的支出分類供封存狀態核對");
    for (const item of excludedExpenseCategories) {
      assert.equal(item.archived, true, `選單外支出分類「${item.name}」應已封存`);
    }
  },
);

// T347：確認表單保留輸入並顯示儲存錯誤，且訊息與 API 錯誤一致。
Then(
  '表單顯示錯誤 {string}',
  async ({ world }: { world: FrontendWorld }, errorMessage: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });

    await form.getByText(errorMessage, { exact: true }).waitFor({ state: "visible" });
    await form.getByRole("button", { name: "儲存", exact: true }).waitFor({ state: "visible" });
    assert.equal(world.lastApiResponse?.body?.error?.message, errorMessage, "表單錯誤應與 API 權威錯誤訊息一致");

    await form.getByLabel("項目", { exact: true }).waitFor({ state: "visible" });
    assert.equal(await form.getByLabel("項目", { exact: true }).inputValue(), "火鍋", "表單錯誤後應保留項目輸入");
    assert.equal(await form.getByLabel("付款合計（元）", { exact: true }).inputValue(), "900", "表單錯誤後應保留付款合計");
    assert.equal(await form.getByLabel("自己分攤（元）", { exact: true }).inputValue(), "300", "表單錯誤後應保留自己分攤");
  },
);

// T349：確認金額輸入未送出時，欄位下方顯示整數元驗證提示。
Then(
  '金額欄位提示 {string}',
  async ({ world }: { world: FrontendWorld }, hint: string) => {
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    const amountField = form.getByLabel("金額（元）", { exact: true });

    await amountField.waitFor({ state: "visible" });
    await form.getByText(hint, { exact: true }).waitFor({ state: "visible" });
    assert.equal(await amountField.inputValue(), "85.5", "金額驗證提示出現時應保留原始輸入");
    assert.equal(
      apiRequestCount(page),
      world.memo["amountFieldRequestCount"],
      "欄位驗證提示不應送出任何 API 請求",
    );
  },
);

// T350：確認代墊付款明細同時呈現付款合計、本人分攤與各對象分攤，並核對交易 API 權威資料。
Then(
  '明細頁顯示付款合計 {int}，並列出自己 {int}、代墊 {string} {int}、代墊 {string} {int}',
  async (
    { world }: { world: FrontendWorld },
    paymentTotal: number,
    selfShare: number,
    firstCounterparty: string,
    firstShare: number,
    secondCounterparty: string,
    secondShare: number,
  ) => {
    assert.ok(world.currentUserName, "目前沒有已載入交易明細頁的使用者");
    const page = world.page;
    const transactionId = new URL(page.url()).pathname.match(/^\/records\/([^/]+)$/)?.[1];
    assert.ok(transactionId, `目前頁面不是交易明細頁：${page.url()}`);
    const details = page.getByRole("region", { name: "分攤明細" });

    await details.getByText(new RegExp(`付款合計\\s*\\$${paymentTotal}\\s*・\\s*自己分攤\\s*\\$${selfShare}`)).waitFor({ state: "visible" });
    await details.getByText(new RegExp(`${firstCounterparty}\\s+分攤\\s*\\$${firstShare}`)).waitFor({ state: "visible" });
    await details.getByText(new RegExp(`${secondCounterparty}\\s+分攤\\s*\\$${secondShare}`)).waitFor({ state: "visible" });

    const authoritative = await world.api<{
      kind?: string;
      amount?: number;
      paymentTotal?: number | null;
      shares?: Array<{ counterparty: { name: string }; amount: number }>;
    }>("GET", `/transactions/${transactionId}`, {}, world.currentUserName);
    assert.equal(authoritative.status, 200, `讀取交易明細權威資料失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.kind, "split_payment", "目前交易不是代墊付款");
    assert.equal(authoritative.body.paymentTotal, paymentTotal, "交易 API 付款合計與預期不一致");
    assert.equal(authoritative.body.amount, selfShare, "交易 API 本人分攤與預期不一致");
    const shares = authoritative.body.shares ?? [];
    assert.deepEqual(
      [
        shares.find((share) => share.counterparty.name === firstCounterparty)?.amount,
        shares.find((share) => share.counterparty.name === secondCounterparty)?.amount,
      ],
      [firstShare, secondShare],
      "交易 API 各對象分攤與預期不一致",
    );
  },
);

// T351：確認點選對象後進入該往來明細，並核對來源交易關聯。
Then(
  '畫面進入 {string} 由 {string} 產生的往來明細頁',
  async ({ world }: { world: FrontendWorld }, counterpartyName: string, title: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易`);

    const page = world.page;
    const debtId = new URL(page.url()).pathname.match(/^\/balances\/([^/]+)$/)?.[1];
    assert.ok(debtId, `目前頁面不是往來明細頁：${page.url()}`);
    await page.getByRole("heading", { name: counterpartyName, exact: true }).waitFor({ state: "visible" });
    await page.getByText(`此往來由「${title}」產生`, { exact: true }).waitFor({ state: "visible" });

    const authoritative = await world.api<{
      counterparty?: { name?: string };
      sourceTransactionId?: string | null;
    }>("GET", `/debts/${debtId}`, {}, world.currentUserName);
    assert.equal(authoritative.status, 200, `讀取「${counterpartyName}」往來權威資料失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.counterparty?.name, counterpartyName, "往來 API 對象與預期不一致");
    assert.equal(authoritative.body.sourceTransactionId, transaction.id, "往來 API 來源交易與預期不一致");
  },
);

// T352：確認儲存失敗時顯示錯誤與恢復按鈕，並核對錯誤 API 回應且沒有成功提示。
Then(
  '畫面顯示錯誤 {string} 與 {string} 按鈕',
  async ({ world }: { world: FrontendWorld }, errorMessage: string, buttonName: string) => {
    const expectedStatus = buttonName === "重試" ? 503 : buttonName === "重新載入" ? 409 : undefined;
    assert.ok(expectedStatus, `不支援的錯誤恢復按鈕「${buttonName}」`);

    const page = world.page;
    await page.getByText(errorMessage, { exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: buttonName, exact: true }).waitFor({ state: "visible" });

    const apiResponse = world.lastApiResponse;
    assert.ok(apiResponse, "儲存失敗後應記錄最後一個 API 回應");
    assert.equal(apiResponse.status, expectedStatus, `「${buttonName}」錯誤應對應 HTTP ${expectedStatus}`);
    assert.equal(apiResponse.body?.error?.message, errorMessage, "畫面錯誤應與 API 權威錯誤訊息一致");
    assert.equal(await page.getByText("已儲存", { exact: true }).count(), 0, "儲存失敗時不得顯示成功提示");
  },
);

// T353：確認分攤保存失敗後，明細仍顯示原本人與對象分攤，並核對交易 API 權威資料。
Then(
  '明細頁仍顯示自己 {int}、代墊 {string} {int}',
  async (
    { world }: { world: FrontendWorld },
    selfShare: number,
    counterpartyName: string,
    counterpartyShare: number,
  ) => {
    assert.ok(world.currentUserName, "目前沒有已載入交易明細頁的使用者");
    const page = world.page;
    const transactionId = new URL(page.url()).pathname.match(/^\/records\/([^/]+)$/)?.[1];
    assert.ok(transactionId, `目前頁面不是交易明細頁：${page.url()}`);

    await page.getByText(new RegExp(`自己分攤\\s*\\$${selfShare}`)).waitFor({ state: "visible" });
    await page.getByText(new RegExp(`${counterpartyName}\\s+分攤\\s*\\$${counterpartyShare}`)).waitFor({ state: "visible" });

    const authoritative = await world.api<{
      kind?: string;
      amount?: number;
      shares?: Array<{ counterparty: { name: string }; amount: number }>;
    }>("GET", `/transactions/${transactionId}`, {}, world.currentUserName);
    assert.equal(authoritative.status, 200, `讀取交易明細權威資料失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.kind, "split_payment", "目前交易不是代墊付款");
    assert.equal(authoritative.body.amount, selfShare, "交易 API 本人分攤與預期不一致");
    assert.equal(
      authoritative.body.shares?.find((share) => share.counterparty.name === counterpartyName)?.amount,
      counterpartyShare,
      "交易 API 對象分攤與預期不一致",
    );
  },
);

// T354：版本衝突後重新載入，確認最新金額已呈現在明細頁且衝突訊息消失。
Then(
  '明細頁顯示 {string} 金額 {int}',
  async ({ world }: { world: FrontendWorld }, title: string, amount: number) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易`);
    assert.ok(world.currentUserName, "目前沒有已載入交易明細頁的使用者");

    const page = world.page;
    assert.equal(new URL(page.url()).pathname, `/records/${transaction.id}`, `「${title}」明細頁尚未載入`);
    await page.getByText(title, { exact: true }).waitFor({ state: "visible" });
    await page.getByText(`−$${amount.toLocaleString("en-US")}`, { exact: true }).waitFor({ state: "visible" });
    assert.equal(await page.getByText("資料已被其他入口更新", { exact: true }).count(), 0, "重新載入最新內容後衝突訊息應消失");

    const authoritative = await world.api<{ title?: string; amount?: number }>(
      "GET",
      `/transactions/${transaction.id}`,
      {},
      world.currentUserName,
    );
    assert.equal(authoritative.status, 200, `讀取「${title}」權威明細失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.title, title, "交易 API 項目與預期不一致");
    assert.equal(authoritative.body.amount, amount, "交易 API 金額與預期不一致");
  },
);

// T356：確認刪除交易後回到所有紀錄，且該項目已從列表移除。
Then(
  '畫面回到 "所有紀錄"，列表不再有 {string}',
  async ({ world }: { world: FrontendWorld }, title: string) => {
    const page = world.page;
    await page.waitForURL((url) => url.pathname === "/records");
    await page.getByRole("heading", { name: "所有紀錄", exact: true }).waitFor({ state: "visible" });
    const matchingRows = page.locator(".record-row").filter({
      has: page.getByText(title, { exact: true }),
    });
    assert.equal(await matchingRows.count(), 0, `所有紀錄列表不應再包含「${title}」`);
  },
);

// T357：確認刪除後交易 API 回 404，且帳本快照中已無該交易列。
Then(
  '帳上已沒有 {string}',
  async ({ world }: { world: FrontendWorld }, title: string) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易識別資料`);

    const response = await world.api("GET", `/transactions/${transaction.id}`, {}, world.currentUserName);
    assert.equal(response.status, 404, `刪除後讀取「${title}」應回 404，實際為 ${response.status}`);

    const snapshot = await world.snapshot(world.currentUserName);
    const rows = snapshot.transactions as Array<Record<string, unknown>> | undefined;
    assert.ok(Array.isArray(rows), "帳本快照缺少 transactions 資料列");
    assert.equal(
      rows.some((row) => row.transaction_id === transaction.id),
      false,
      `資料庫快照仍包含「${title}」交易`,
    );
  },
);

// T358：確認開啟他人交易明細時顯示無權存取狀態，且明細 API 回 403 ACCESS_DENIED。
Then(
  '畫面顯示 "無權存取此資料"',
  async ({ world }: { world: FrontendWorld }) => {
    assert.ok(world.currentUserName, "目前沒有已登入的使用者");
    const transaction = Object.values(world.transactions).find((candidate) => candidate.id);
    assert.ok(transaction?.id, "找不到目前情境的交易識別資料");

    const page = world.page;
    await page.getByText("無權存取此資料", { exact: true }).waitFor({ state: "visible" });
    const response = world.lastApiResponse;
    assert.ok(response, "頁面尚未記錄交易明細 API 回應");
    assert.equal(response.method, "GET", "權限檢查應由交易明細 GET API 回應");
    assert.equal(
      new URL(response.url).pathname,
      `/api/v1/transactions/${transaction.id}`,
      "權限檢查應對應目前交易的明細 API",
    );
    assert.equal(response.status, 403, `開啟他人交易明細應回 403，實際為 ${response.status}`);
    assert.equal(response.body?.error?.code, "ACCESS_DENIED", "交易明細 API 應回 ACCESS_DENIED");
  },
);

// T359：確認其他使用者的交易項目與金額沒有出現在拒絕頁面或頁面 API 回應。
Then(
  '畫面不含 {string} 的任何紀錄內容',
  async ({ world }: { world: FrontendWorld }, ownerName: string) => {
    const page = world.page;
    const detailPath = new URL(page.url()).pathname;
    const transactionId = detailPath.match(/^\/records\/([^/]+)$/)?.[1];
    assert.ok(transactionId, `目前頁面不是交易明細頁：${detailPath}`);

    const transactionTitle = Object.keys(world.transactions).find(
      (title) => world.transactions[title]?.id === transactionId,
    );
    assert.ok(transactionTitle, `找不到交易 ${transactionId} 對應的項目`);
    const ownerResponse = await world.api<{ title?: string; amount?: number }>(
      "GET",
      `/transactions/${transactionId}`,
      {},
      ownerName,
    );
    assert.equal(ownerResponse.status, 200, `無法以擁有者「${ownerName}」讀取權威交易（${ownerResponse.status}）`);
    const title = ownerResponse.body.title ?? transactionTitle;
    const amount = ownerResponse.body.amount;
    assert.equal(title, transactionTitle, "擁有者交易 API 的項目名稱與 Given 建立的交易不一致");
    assert.equal(typeof amount, "number", "擁有者交易 API 缺少數值金額");

    const pageText = await page.locator("body").innerText();
    assert.equal(pageText.includes(title), false, `拒絕頁面不應包含擁有者交易項目「${title}」`);
    assert.equal(pageText.includes(String(amount)), false, `拒絕頁面不應包含擁有者交易金額 ${amount}`);

    const response = world.lastApiResponse;
    assert.ok(response, "拒絕頁面應記錄其 API 回應");
    assert.equal(response.status, 403, `拒絕頁面的 API 應回 403，實際為 ${response.status}`);
    const responseBody = JSON.stringify(response.body ?? "");
    assert.equal(responseBody.includes(title), false, `頁面 API 回應不應包含擁有者交易項目「${title}」`);
    assert.equal(responseBody.includes(String(amount)), false, `頁面 API 回應不應包含擁有者交易金額 ${amount}`);
  },
);

// 列上沒有修改按鈕（2026-11-22）：開啟所有紀錄、點該列進明細頁，再按明細頁的「修改」。
When(
  '{string} 在所有紀錄點選 {string} 的修改',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.goto("/records");
    await settle(page);
    const row = page.locator(".record-row").filter({ has: page.getByText(title, { exact: true }) });
    await row.getByRole("link", { name: title, exact: true }).click();
    await page.waitForURL((url) => url.pathname === `/records/${transaction.id}`);
    await settle(page);
    await page.getByRole("button", { name: "修改", exact: true }).click();
    await expect(page.getByRole("button", { name: "儲存", exact: true })).toBeVisible();
  },
);

Then('所有紀錄的 {string} 列沒有 {string} 按鈕', async ({ world }: { world: FrontendWorld }, title: string, button: string) => {
  // 這句可以緊接在 Given 之後，還沒開過頁面；沒有目前使用者時用情境裡唯一的使用者。
  const users = Object.keys(world.users);
  const userName = world.currentUserName ?? (users.length === 1 ? users[0] : undefined);
  assert.ok(userName, "無法判斷要用哪位使用者開啟所有紀錄");
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.goto("/records");
  await settle(page);
  const row = page.locator(".records-panel .record-row").filter({ has: page.getByRole("link", { name: title, exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("link", { name: title, exact: true })).toHaveAttribute("href", /^\/records\//);
  await expect(row.getByRole("button", { name: new RegExp(button) })).toHaveCount(0);
});

Then('明細頁開啟 {string} 的編輯表單', async ({ world }: { world: FrontendWorld }, title: string) => {
  const page = world.page;
  await expect(page.getByLabel("項目", { exact: true })).toHaveValue(title);
  await expect(page.getByLabel("金額", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "儲存", exact: true })).toBeVisible();
});

Given('{string} 的備註是 {string}', async ({ world }: { world: FrontendWorld }, title: string, note: string) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
  const current = await world.api<{ version?: number }>("GET", `/transactions/${transaction.id}`);
  assert.equal(current.status, 200, `讀取「${title}」失敗（${current.status}）`);
  const updated = await world.api("PATCH", `/transactions/${transaction.id}`, { body: { note }, ifMatch: current.body.version });
  assert.equal(updated.status, 200, `設定「${title}」備註失敗（${updated.status}）`);
});

async function saveDetailEdit(world: FrontendWorld, userName: string, fill: (page: Page) => Promise<void>) {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.getByRole("button", { name: "修改", exact: true }).click();
  await fill(page);
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && /^\/api\/v1\/transactions\/[^/]+$/.test(new URL(response.url()).pathname));
  await page.getByRole("button", { name: "儲存", exact: true }).click();
  const response = await saved;
  assert.equal(response.status(), 200, `儲存明細失敗（${response.status()}）`);
  await settle(page);
  return response.request().postDataJSON();
}

When(
  '{string} 把項目改為 {string}、備註改為 {string} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, note: string) => {
    const body = await saveDetailEdit(world, userName, async (page) => {
      await page.getByLabel("項目", { exact: true }).fill(title);
      await page.getByLabel("備註", { exact: true }).fill(note);
    });
    assert.deepEqual(body, { title, note }, "應只送出有變更的欄位");
  },
);

When('{string} 清空備註並儲存', async ({ world }: { world: FrontendWorld }, userName: string) => {
  const body = await saveDetailEdit(world, userName, async (page) => {
    await page.getByLabel("備註", { exact: true }).fill("");
  });
  assert.deepEqual(body, { note: null }, "清空備註應送出 null");
});

async function readCurrentDetail(world: FrontendWorld) {
  const id = new URL(world.page.url()).pathname.match(/^\/records\/([^/]+)$/)?.[1];
  assert.ok(id, `目前頁面不是交易明細頁：${world.page.url()}`);
  const detail = await world.api<{ title?: string; note?: string | null; amount?: number }>("GET", `/transactions/${id}`);
  assert.equal(detail.status, 200, `讀取明細失敗（${detail.status}）`);
  return detail.body;
}

Then('明細頁顯示項目 {string}、備註 {string}', async ({ world }: { world: FrontendWorld }, title: string, note: string) => {
  const page = world.page;
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
  await expect(page.locator(".transaction-meta").getByText(note, { exact: true })).toBeVisible();
  const detail = await readCurrentDetail(world);
  assert.equal(detail.title, title);
  assert.equal(detail.note, note);
  assert.equal(detail.amount, 250, "只改項目與備註時金額不應改變");
});

Then("明細頁沒有備註", async ({ world }: { world: FrontendWorld }) => {
  await expect(world.page.locator(".transaction-meta").getByText("備註", { exact: true })).toHaveCount(0);
  const detail = await readCurrentDetail(world);
  assert.equal(detail.note, null);
});

// 2026-11-08 重新走查補充（R02、R03、R07、R08）。
Then('畫面提示 {string}', async ({ world }: { world: FrontendWorld }, message: string) => {
  await expect(world.page.getByRole("status").filter({ hasText: message })).toBeVisible();
});

When('{string} 確認刪除時連線中斷', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  world.beforeSnapshot = await world.snapshot(userName);
  await page.route("**/api/v1/transactions/*", (route) => route.request().method() === "DELETE" ? route.abort("internetdisconnected") : route.continue());
  try {
    await page.getByRole("dialog").getByRole("button", { name: "確認刪除", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  } finally {
    await page.unroute("**/api/v1/transactions/*");
  }
});

Then('確認面板說明 {string}，並可以再試一次', async ({ world }: { world: FrontendWorld }, message: string) => {
  const dialog = world.page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toHaveText(message);
  await expect(dialog.getByRole("button", { name: "再試一次", exact: true })).toBeEnabled();
});

When('{string} 把金額改成 {int} 但不儲存，點側欄的 {string}', async ({ world }: { world: FrontendWorld }, userName: string, amount: number, linkName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const nativeDialogs: string[] = [];
  page.on("dialog", (dialog) => { nativeDialogs.push(dialog.message()); void dialog.dismiss(); });
  world.memo.nativeDialogs = nativeDialogs;
  const section = page.getByRole("region", { name: "收支明細" });
  await section.getByRole("button", { name: "修改", exact: true }).click();
  await section.getByRole("textbox", { name: "金額", exact: true }).fill(String(amount));
  await page.getByRole("complementary", { name: "桌面導覽側欄" }).getByRole("link", { name: linkName, exact: true }).click();
});

Then('站內對話框詢問 {string}', async ({ world }: { world: FrontendWorld }, title: string) => {
  await expect(world.page.getByRole("dialog", { name: title })).toBeVisible();
  assert.deepEqual(world.memo.nativeDialogs ?? [], [], "不應出現瀏覽器原生對話框");
});

When('{string} 在對話框選 {string}', async ({ world }: { world: FrontendWorld }, userName: string, buttonName: string) => {
  const page = await world.pageFor(userName);
  await page.getByRole("dialog").getByRole("button", { name: buttonName, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

Then('仍在 {string} 的明細頁，金額欄位是 {int}', async ({ world }: { world: FrontendWorld }, title: string, amount: number) => {
  const page = world.page;
  await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/records\/[^/?]+(\?.*)?$/);
  await expect(page.getByRole("region", { name: "收支明細" }).getByRole("textbox", { name: "金額", exact: true })).toHaveValue(String(amount));
});

When('{string} 開始修改並打開日期面板', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const section = page.getByRole("region", { name: "收支明細" });
  await section.getByRole("button", { name: "修改", exact: true }).click();
  await section.getByRole("button", { name: "日期", exact: true }).click();
});

Then('日期面板的翻頁按鈕名稱為 {string} 與 {string}', async ({ world }: { world: FrontendWorld }, previous: string, next: string) => {
  const panel = world.page.locator(".mantine-Popover-dropdown:visible").last();
  await expect(panel.getByRole("button", { name: previous, exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: next, exact: true })).toBeVisible();
});

// ───────────── 商家（收支/dsl.md「商家」） ─────────────

Given('{string} 的商家是 {string}', async ({ world }: { world: FrontendWorld }, title: string, merchant: string) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
  const current = await world.api<{ version?: number }>("GET", `/transactions/${transaction.id}`);
  assert.equal(current.status, 200, `讀取「${title}」失敗（${current.status}）`);
  const updated = await world.api("PATCH", `/transactions/${transaction.id}`, { body: { merchant }, ifMatch: current.body.version });
  assert.equal(updated.status, 200, `設定「${title}」商家失敗（${updated.status}）`);
});

When(
  '{string} 在記帳表單填入支出 {string} {int}、商家 {string} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number, merchant: string) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });
    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);

    await form.getByLabel("項目", { exact: true }).fill(title);
    await form.getByLabel("商家", { exact: true }).fill(merchant);
    await form.getByLabel("金額（元）", { exact: true }).fill(String(amount));
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/transactions");
    await form.getByRole("button", { name: "儲存", exact: true }).click();
    const response = await saved;
    assert.equal(response.status(), 201, `新增支出「${title}」失敗（${response.status()}）`);
    assert.equal(response.request().postDataJSON().merchant, merchant, "新增支出應送出商家");
    const body = await response.json() as { transactionId?: string; version?: number };
    assert.ok(body.transactionId, `新增支出「${title}」的回應缺少 transactionId`);
    await expect(form).toBeHidden();
    world.transactions[title] = { id: body.transactionId, version: body.version };
  },
);

Then('{string} 的明細頁顯示商家 {string}', async ({ world }: { world: FrontendWorld }, title: string, merchant: string) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  const page = world.page;
  await page.goto(`/records/${transaction.id}`);
  await settle(page);
  await expect(page.locator(".transaction-meta").getByText(merchant, { exact: true })).toBeVisible();
  const detail = await readCurrentDetail(world);
  assert.equal((detail as { merchant?: string | null }).merchant, merchant);
});

When('{string} 把商家改為 {string} 並儲存', async ({ world }: { world: FrontendWorld }, userName: string, merchant: string) => {
  const body = await saveDetailEdit(world, userName, async (page) => {
    await page.getByLabel("商家", { exact: true }).fill(merchant);
  });
  assert.deepEqual(body, { merchant }, "應只送出商家");
});

When('{string} 清空商家並儲存', async ({ world }: { world: FrontendWorld }, userName: string) => {
  const body = await saveDetailEdit(world, userName, async (page) => {
    await page.getByLabel("商家", { exact: true }).fill("");
  });
  assert.deepEqual(body, { merchant: null }, "清空商家應送出 null");
});

Then('明細頁顯示商家 {string}', async ({ world }: { world: FrontendWorld }, merchant: string) => {
  await expect(world.page.locator(".transaction-meta").getByText(merchant, { exact: true })).toBeVisible();
  const detail = await readCurrentDetail(world);
  assert.equal((detail as { merchant?: string | null }).merchant, merchant);
});

Then("明細頁沒有商家", async ({ world }: { world: FrontendWorld }) => {
  await expect(world.page.locator(".transaction-meta").getByText("商家", { exact: true })).toHaveCount(0);
  const detail = await readCurrentDetail(world);
  assert.equal((detail as { merchant?: string | null }).merchant, null);
});

// ───────────── 兩層分類（收支/dsl.md「兩層分類」） ─────────────

const entryForm = (page: Page) => page.locator('[aria-label="記一筆"]');
// 記一筆的分類是圖示格子：大類一排格子，大類有子類別時下方出現子類別按鈕。
const categoryGrid = (page: Page) => entryForm(page).getByRole("radiogroup", { name: "分類", exact: true });
const groupTile = (page: Page, group: string) => categoryGrid(page).getByRole("radio", { name: group, exact: true });
const subcategoryGroup = (page: Page) => entryForm(page).getByRole("radiogroup", { name: /的子類別$/ });

async function pickCategory(page: Page, group: string, child?: string) {
  await groupTile(page, group).click();
  if (child) await subcategoryGroup(page).getByRole("radio", { name: child, exact: true }).click();
}

async function saveEntry(world: FrontendWorld, userName: string, title: string, amount: number, group: string, child?: string) {
  const page = await world.pageFor(userName);
  const form = entryForm(page);
  await form.waitFor({ state: "visible" });
  world.currentUserName = userName;
  world.beforeSnapshot = await world.snapshot(userName);
  await form.getByLabel("項目", { exact: true }).fill(title);
  await form.getByLabel("金額（元）", { exact: true }).fill(String(amount));
  await pickCategory(page, group, child);
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/transactions");
  await form.getByRole("button", { name: "儲存", exact: true }).click();
  const response = await saved;
  assert.equal(response.status(), 201, `新增支出「${title}」失敗（${response.status()}）`);
  assert.equal(response.request().postDataJSON().categoryId, await categoryIdOf(world, group, child), "送出的分類應是選到的子類別，沒選子類別時是大類");
  const body = await response.json() as { transactionId?: string; version?: number };
  assert.ok(body.transactionId, `新增支出「${title}」的回應缺少 transactionId`);
  await expect(form).toBeHidden();
  world.transactions[title] = { id: body.transactionId, version: body.version };
}

Given('{string} 的支出分類 {string} 底下有子類別 {string}', async ({ world }: { world: FrontendWorld }, userName: string, group: string, child: string) => {
  let parent = (await expenseCategories(world, userName)).find((item) => !item.parentCategoryId && item.name === group);
  if (!parent) {
    const created = await world.api<SettingsCategory>("POST", "/categories", { body: { name: group, kind: "expense" } }, userName);
    assert.equal(created.status, 201, `建立大類「${group}」失敗（${created.status}）`);
    parent = created.body;
  }
  const sub = await world.api("POST", "/categories", { body: { name: child, kind: "expense", parentCategoryId: parent.categoryId } }, userName);
  assert.equal(sub.status, 201, `建立子類別「${child}」失敗（${sub.status}）：${JSON.stringify(sub.body)}`);
});

When(
  '{string} 在記帳表單填入支出 {string} {int}，大類選 {string}、子類別選 {string} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number, group: string, child: string) => {
    await saveEntry(world, userName, title, amount, group, child);
  },
);

When(
  '{string} 在記帳表單填入支出 {string} {int}，大類選 {string}、不選子類別並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number, group: string) => {
    await saveEntry(world, userName, title, amount, group);
  },
);

When('{string} 在記帳表單的大類選 {string}', async ({ world }: { world: FrontendWorld }, userName: string, group: string) => {
  world.currentUserName = userName;
  await pickCategory(await world.pageFor(userName), group);
});

When(
  '{string} 在記帳表單的大類選 {string}、子類別選 {string}，再把大類改為 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, group: string, child: string, nextGroup: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await pickCategory(page, group, child);
    await groupTile(page, nextGroup).click();
  },
);

When('{string} 展開記帳表單的分類欄位', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await categoryGrid(page).waitFor({ state: "visible" });
});

Then('{string} 的明細頁顯示分類 {string}', async ({ world }: { world: FrontendWorld }, title: string, path: string) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  const page = world.page;
  await page.goto(`/records/${transaction.id}`);
  await settle(page);
  await expect(page.locator(".transaction-meta").getByText(path, { exact: true })).toBeVisible();
  const detail = await world.api<{ category?: { name: string; parentName?: string | null } | null }>("GET", `/transactions/${transaction.id}`);
  assert.deepEqual(
    { name: detail.body.category?.name, parentName: detail.body.category?.parentName ?? null },
    categoryFromPath(path),
    `「${title}」的分類權威狀態不符`,
  );
});

Then('記帳表單的大類是 {string}，沒有子類別選單', async ({ world }: { world: FrontendWorld }, group: string) => {
  await expect(groupTile(world.page, group)).toHaveAttribute("aria-checked", "true");
  await expect(subcategoryGroup(world.page)).toHaveCount(0);
});

Then('記帳表單的大類是 {string}、子類別是 {string}', async ({ world }: { world: FrontendWorld }, group: string, child: string) => {
  await expect(groupTile(world.page, group)).toHaveAttribute("aria-checked", "true");
  await expect(subcategoryGroup(world.page).getByRole("radio", { name: child, exact: true })).toHaveAttribute("aria-checked", "true");
});

When('{string} 把分類改為大類 {string}、子類別 {string} 並儲存', async ({ world }: { world: FrontendWorld }, userName: string, group: string, child: string) => {
  const body = await saveDetailEdit(world, userName, async (page) => {
    await page.getByRole("radiogroup", { name: "分類", exact: true }).getByRole("radio", { name: group, exact: true }).click();
    await page.getByRole("radiogroup", { name: `${group}的子類別`, exact: true }).getByRole("radio", { name: child, exact: true }).click();
  });
  assert.deepEqual(body, { categoryId: await categoryIdOf(world, group, child) }, "應只送出改成子類別的分類");
});

// ───────────── 交易來源（收支/dsl.md「交易來源句型（F06）」） ─────────────

const CHANNEL_LABELS: Record<string, string> = { web: "網站", shortcut: "iPhone 捷徑", fixed_plan: "固定支出", installment_plan: "分期付款", csv: "帳單匯入", data_import: "資料匯入", line: "LINE" };

/** 以 Asia/Taipei 寫成 M/D HH:mm；不是今年（台北）的加 YYYY/。 */
function taipeiRecordedAt(iso: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  const thisYear = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric" }).format(new Date());
  const label = `${Number(parts.month)}/${Number(parts.day)} ${parts.hour}:${parts.minute}`;
  return parts.year === thisYear ? label : `${parts.year}/${label}`;
}

Then("明細頁顯示來源 {string} 與記下時間", async ({ world }: { world: FrontendWorld }, source: string) => {
  const detail = await readCurrentDetail(world) as { transactionId: string; channel: string; createdAt: string };
  assert.equal(CHANNEL_LABELS[detail.channel], source, `channel ${detail.channel} 不是「${source}」`);
  const meta = world.page.locator(".transaction-meta");
  await expect(meta.locator("dt", { hasText: /^來源$/ }).locator("+ dd")).toHaveText(source);
  const recorded = meta.locator("dt", { hasText: /^記下時間$/ }).locator("+ dd").locator("time");
  await expect(recorded).toHaveText(taipeiRecordedAt(detail.createdAt));
  await expect(recorded).toHaveAttribute("datetime", detail.createdAt);
  // 建立當下記下過原值時（捷徑句型），修改後的 channel 與 createdAt 必須完全相同。
  const created = (world.memo.createdRecords as Record<string, { channel: string; createdAt: string }> | undefined)?.[detail.transactionId];
  if (created) assert.deepEqual({ channel: detail.channel, createdAt: detail.createdAt }, created, "來源或記下時間與建立時不同");
});

// ── F07 明細返回 ──

// 開啟出發頁，等候列出該筆，再點進明細（走頁面上的連結，驗證 href 本身帶有返回目標）。
async function openDetailFrom(world: FrontendWorld, userName: string, from: string, title: string, open: (page: Page, id: string) => Promise<void>) {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.goto(from);
  await settle(page);
  const loaded = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === `/api/v1/transactions/${transaction.id}` && response.status() === 200);
  await open(page, transaction.id);
  await page.waitForURL((url) => url.pathname === `/records/${transaction.id}`);
  await loaded;
  await settle(page);
  const back = new URL(page.url()).searchParams.get("from");
  assert.ok(back, `進入明細的網址應帶返回目標：${page.url()}`);
  assertSameUrl(back, from, "明細網址的返回目標應為出發頁");
}

function assertSameUrl(actual: string, expected: string, message: string) {
  const a = new URL(actual, "http://x.invalid");
  const e = new URL(expected, "http://x.invalid");
  assert.equal(a.pathname, e.pathname, `${message}（路徑）`);
  const sorted = (url: URL) => [...url.searchParams].sort(([x], [y]) => x.localeCompare(y));
  assert.deepEqual(sorted(a), sorted(e), `${message}（查詢條件）：${actual}`);
}

Given('{string} 從 {string} 開啟 {string} 的明細頁', async ({ world }: { world: FrontendWorld }, userName: string, from: string, title: string) => {
  await openDetailFrom(world, userName, from, title, async (page, id) => {
    const link = page.locator(`main a[href^="/records/${id}?"]:visible`).first();
    await link.waitFor({ state: "visible" });
    await link.click();
  });
});

Given('{string} 從 {string} 點選 {string} 的修改', async ({ world }: { world: FrontendWorld }, userName: string, from: string, title: string) => {
  await openDetailFrom(world, userName, from, title, async (page, id) => {
    await page.locator(`main a[href^="/records/${id}?"]:visible`).first().click();
  });
  // 列上沒有修改按鈕：進明細頁後再按「修改」，返回目標要保留。
  const page = world.page;
  await page.getByRole("button", { name: "修改", exact: true }).click();
  await expect(page.getByRole("button", { name: "儲存", exact: true })).toBeVisible();
  assert.ok(new URL(page.url()).searchParams.get("from"), `開始修改後明細網址應保留返回目標：${page.url()}`);
});

Given('{string} 以返回目標 {string} 開啟 {string} 的明細頁', async ({ world }: { world: FrontendWorld }, userName: string, from: string, title: string) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const loaded = page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === `/api/v1/transactions/${transaction.id}` && response.status() === 200);
  await page.goto(`/records/${transaction.id}?${new URLSearchParams({ from })}`);
  await loaded;
  await settle(page);
});

Then('明細頁的返回連結是 {string}', async ({ world }: { world: FrontendWorld }, name: string) => {
  const link = world.page.getByRole("link", { name: `返回${name}`, exact: true });
  await expect(link).toBeVisible();
  await expect(link).toHaveText(name);
});

When('{string} 把金額改成 {int} 但不儲存，點返回連結', async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const nativeDialogs: string[] = [];
  page.on("dialog", (dialog) => { nativeDialogs.push(dialog.message()); void dialog.dismiss(); });
  world.memo.nativeDialogs = nativeDialogs;
  const section = page.getByRole("region", { name: "收支明細" });
  await section.getByRole("button", { name: "修改", exact: true }).click();
  await section.getByRole("textbox", { name: "金額", exact: true }).fill(String(amount));
  await page.getByRole("main").getByRole("link", { name: /^返回/ }).click();
});

Then('畫面回到網址 {string}', async ({ world }: { world: FrontendWorld }, expected: string) => {
  const page = world.page;
  const path = new URL(expected, "http://x.invalid").pathname;
  await page.waitForURL((url) => url.pathname === path);
  await settle(page);
  assertSameUrl(page.url(), expected, "返回後的網址應為原情境");
});

Then('瀏覽器上一頁不會回到 {string} 的明細頁', async ({ world }: { world: FrontendWorld }, title: string) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易識別資料`);
  const page = world.page;
  await page.goBack();
  await settle(page);
  assert.notEqual(new URL(page.url()).pathname, `/records/${transaction.id}`, "上一頁不應回到明細");
});

// Next 的 Activity 會把離開的頁面隱藏留在 DOM，只看可見的列。
const recordRowNamed = (page: Page, title: string) => page.locator(".record-row:visible").filter({ has: page.getByRole("link", { name: title, exact: true }) });

Then('所有紀錄列表有 {string}', async ({ world }: { world: FrontendWorld }, title: string) => {
  await expect(recordRowNamed(world.page, title)).toHaveCount(1);
});

Then('所有紀錄列表沒有 {string}', async ({ world }: { world: FrontendWorld }, title: string) => {
  const page = world.page;
  await expect(page.getByRole("status", { name: "正在載入紀錄" })).toHaveCount(0);
  await expect(page.locator(".records-summary:visible")).toContainText("筆");
  await expect(recordRowNamed(page, title)).toHaveCount(0);
});

When('{string} 點選主導覽的 {string}', async ({ world }: { world: FrontendWorld }, userName: string, linkName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.getByRole("complementary", { name: "桌面導覽側欄" }).getByRole("link", { name: linkName, exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/records");
  await settle(page);
});

Then('所有紀錄回到本月，沒有搜尋與其他條件', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  // 「本月」以瀏覽器的時間為準：測試把瀏覽器時鐘固定在伺服器的測試日期。
  const month = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date()).slice(0, 7));
  // 等一段時間再讀，避免只看到切換中的短暫狀態；網址與欄位在同一次讀取中確認。
  await page.waitForTimeout(1500);
  await expect.poll(async () => page.evaluate(() => ({
    params: [...new URL(location.href).searchParams].map(([key, value]) => `${key}=${value}`).join("&"),
    search: [...document.querySelectorAll<HTMLInputElement>("#record-search")].find((input) => input.offsetParent !== null)?.value,
  }))).toEqual({ params: `month=${month}`, search: "" });
  await expect(page.getByTestId("record-filter-chip").filter({ visible: true })).toHaveCount(1);
});

// ───────────── 新增時的備註（收支/dsl.md「新增時的備註」） ─────────────

const unescapeNote = (note: string) => note.replace(/\n/g, "\n");

async function addEntryWithNote(world: FrontendWorld, userName: string, kind: string, title: string, amount: number, note: string) {
  assert.ok(kind === "支出" || kind === "收入", `收支只能是支出或收入：${kind}`);
  const page = await world.pageFor(userName);
  const form = page.locator('[aria-label="記一筆"]');
  await form.waitFor({ state: "visible" });
  world.currentUserName = userName;
  world.beforeSnapshot = await world.snapshot(userName);

  await form.getByRole("tab", { name: kind, exact: true }).click();
  await form.getByLabel("項目", { exact: true }).fill(title);
  await form.getByLabel("金額（元）", { exact: true }).fill(String(amount));
  await form.getByLabel("備註", { exact: true }).fill(note);
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/transactions");
  await form.getByRole("button", { name: "儲存", exact: true }).click();
  const response = await saved;
  assert.equal(response.status(), 201, `新增${kind}「${title}」失敗（${response.status()}）`);
  const body = await response.json() as { transactionId?: string; version?: number };
  assert.ok(body.transactionId, `新增${kind}「${title}」的回應缺少 transactionId`);
  await expect(form).toBeHidden();
  world.transactions[title] = { id: body.transactionId, version: body.version };
  return response.request().postDataJSON() as { note?: string };
}

When(
  '{string} 在記帳表單填入{word} {string} {int}、備註 {string} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, kind: string, title: string, amount: number, note: string) => {
    const sent = await addEntryWithNote(world, userName, kind, title, amount, unescapeNote(note));
    assert.equal(sent.note, unescapeNote(note), "新增時應送出備註");
  },
);

When(
  '{string} 在記帳表單填入{word} {string} {int}、備註只填空白並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, kind: string, title: string, amount: number) => {
    const sent = await addEntryWithNote(world, userName, kind, title, amount, "   ");
    assert.equal("note" in sent, false, "備註只有空白時不應送出 note");
  },
);

async function openDetailOf(world: FrontendWorld, title: string) {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  await world.page.goto(`/records/${transaction.id}`);
  await settle(world.page);
}

Then('{string} 的明細頁顯示備註 {string}', async ({ world }: { world: FrontendWorld }, title: string, note: string) => {
  const expected = unescapeNote(note);
  await openDetailOf(world, title);
  const meta = world.page.locator(".transaction-meta");
  const noteValue = meta.locator("dt", { hasText: /^備註$/ }).locator("xpath=following-sibling::dd[1]");
  await expect(noteValue).toHaveText(expected);
  // 換行要照原樣顯示，不能擠成一行。
  if (expected.includes("\n")) expect(await noteValue.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("pre-line");
  const detail = await readCurrentDetail(world);
  assert.equal(detail.note, expected);
});

Then('{string} 的明細頁沒有備註', async ({ world }: { world: FrontendWorld }, title: string) => {
  await openDetailOf(world, title);
  await expect(world.page.locator(".transaction-meta").getByText("備註", { exact: true })).toHaveCount(0);
  const detail = await readCurrentDetail(world);
  assert.equal(detail.note, null);
});

// ───────────── 連續記（收支/dsl.md「連續記（2026-12-13）」） ─────────────

const postedTransaction = (page: Page) => page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/transactions");

/** 在開著的記帳表單填好欄位，按指定按鈕並等新增完成；回寫 world.transactions[項目]。 */
async function submitEntry(world: FrontendWorld, userName: string, fields: { title: string; amount?: number; merchant?: string; source?: string; date?: string }, button: "儲存" | "存並記下一筆") {
  const page = await world.pageFor(userName);
  const form = entryForm(page);
  await form.waitFor({ state: "visible" });
  world.currentUserName = userName;
  world.beforeSnapshot = await world.snapshot(userName);
  await form.getByLabel("項目", { exact: true }).fill(fields.title);
  if (fields.merchant !== undefined) await form.getByLabel("商家", { exact: true }).fill(fields.merchant);
  if (fields.amount !== undefined) await form.getByLabel("金額（元）", { exact: true }).fill(String(fields.amount));
  if (fields.date || fields.source) await expandEntryDetails(form);
  if (fields.date) await selectMantineDate(page, form, "日期", fields.date);
  if (fields.source) await selectMantineOption(page, form.getByRole("combobox", { name: "付款來源", exact: true }), fields.source);
  const saved = postedTransaction(page);
  await form.getByRole("button", { name: button, exact: true }).click();
  const response = await saved;
  assert.equal(response.status(), 201, `新增「${fields.title}」失敗（${response.status()}）`);
  const body = await response.json() as { transactionId?: string; version?: number };
  assert.ok(body.transactionId, `新增「${fields.title}」的回應缺少 transactionId`);
  world.transactions[fields.title] = { id: body.transactionId, version: body.version };
  if (button === "儲存") await expect(form).toBeHidden();
  else await expect(form.getByRole("status")).toContainText(`已儲存「${fields.title}」`);
}

// 不合法的金額：保留原文、顯示錯誤、不送出（TX-F46）。
When("{string} 在記帳表單填入支出 {string}、金額輸入 {string} 並嘗試儲存", async ({ world }: { world: FrontendWorld }, userName: string, title: string, amountText: string) => {
  const page = await world.pageFor(userName);
  world.beforeSnapshot = await world.snapshot(userName);
  const form = page.locator('[aria-label="記一筆"]');
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/transactions") writes.push(request.url());
  });
  world.memo["invalidAmountWrites"] = writes;
  await form.getByLabel("項目", { exact: true }).fill(title);
  const amountField = form.getByLabel("金額（元）", { exact: true });
  await amountField.fill(amountText);
  await form.getByRole("button", { name: "儲存", exact: true }).click();
  await expect(amountField).toHaveAttribute("aria-invalid", "true");
});

Then("金額欄位仍是 {string}，並顯示錯誤 {string}", async ({ world }: { world: FrontendWorld }, amountText: string, message: string) => {
  const form = world.page.locator('[aria-label="記一筆"]');
  await expect(form.getByText(message, { exact: true })).toBeVisible();
  await expect(form.getByLabel("金額（元）", { exact: true })).toHaveValue(amountText);
  assert.deepEqual(world.memo["invalidAmountWrites"], [], "金額不合法時不應送出新增交易");
});

When("{string} 在記帳表單填入支出 {string} {int} 並儲存", async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number) => {
  await submitEntry(world, userName, { title, amount }, "儲存");
});

When("{string} 在記帳表單填入支出 {string} {int}、日期 {date} 並存並記下一筆", async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number, date: string) => {
  await submitEntry(world, userName, { title, amount, date }, "存並記下一筆");
});

When(
  "{string} 在記帳表單填入支出 {string} {int}、商家 {string}、付款來源 {string}、日期 {date} 並存並記下一筆",
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number, merchant: string, source: string, date: string) => {
    await submitEntry(world, userName, { title, amount, merchant, source, date }, "存並記下一筆");
  },
);

When("{string} 在記帳表單填入項目 {string} 並接著儲存", async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
  await submitEntry(world, userName, { title }, "儲存");
});

When("{string} 在記帳表單填入項目 {string} 並接著存並記下一筆", async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
  await submitEntry(world, userName, { title }, "存並記下一筆");
});

Then("記帳表單仍開著，提示 {string}", async ({ world }: { world: FrontendWorld }, notice: string) => {
  const form = entryForm(world.page);
  await expect(form).toBeVisible();
  await expect(form.getByRole("status")).toHaveText(notice);
  await expect(form.getByLabel("項目", { exact: true })).toBeFocused();
  await expect(world.page.locator(".save-toast"), "連續記時不顯示全站儲存提示").toHaveCount(0);
});

Then("記帳表單的項目、商家是空的，金額 {int}、備註 {string} 留著", async ({ world }: { world: FrontendWorld }, amount: number, note: string) => {
  const form = entryForm(world.page);
  await expect(form.getByLabel("項目", { exact: true })).toHaveValue("");
  await expect(form.getByLabel("商家", { exact: true })).toHaveValue("");
  await expect(form.getByLabel("金額（元）", { exact: true })).toHaveValue(amount.toLocaleString("en-US"));
  await expect(form.getByLabel("備註", { exact: true })).toHaveValue(note);
});

Then("記帳表單的日期為 {date}，付款來源為 {string}，分類為 {string}", async ({ world }: { world: FrontendWorld }, date: string, source: string, category: string) => {
  const page = world.page;
  const form = entryForm(page);
  await expect(form.locator('input[name="transactionDate"]')).toHaveValue(date);
  await expect(form.locator(".entry-defaults")).toContainText(`${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`);
  await expandEntryDetails(form);
  await expect(form.getByRole("combobox", { name: "付款來源", exact: true })).toHaveValue(source);
  await expect(groupTile(page, category)).toBeChecked();
});

Then("{string} 記在 {date}，金額 {int}、付款來源 {string}、分類 {string}", async ({ world }: { world: FrontendWorld }, title: string, date: string, amount: number, source: string, category: string) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  const detail = await world.api<{ transactionDate: string; amount: number; paymentSource?: { name: string } | null; category?: { name: string; parentName?: string | null } | null }>("GET", `/transactions/${transaction.id}`);
  assert.equal(detail.status, 200, `讀取「${title}」失敗（${detail.status}）`);
  const path = detail.body.category ? [detail.body.category.parentName, detail.body.category.name].filter(Boolean).join(" › ") : null;
  assert.deepEqual(
    { date: detail.body.transactionDate, amount: detail.body.amount, source: detail.body.paymentSource?.name ?? null, category: path },
    { date, amount, source, category },
    `「${title}」存下的內容不符`,
  );
});

Then("記帳表單已關閉", async ({ world }: { world: FrontendWorld }) => {
  await expect(entryForm(world.page)).toBeHidden();
});

Then("再開啟記帳表單時日期是今天、項目是空的", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const width = page.viewportSize()?.width ?? 1440;
  await page.getByRole("button", { name: width <= 920 ? "＋記帳" : "＋ 記一筆" }).click();
  const form = entryForm(page);
  await form.waitFor({ state: "visible" });
  await expect(form.getByLabel("項目", { exact: true })).toHaveValue("");
  await expect(form.locator(".entry-defaults")).toContainText("今天");
  await expect(form.locator('input[name="transactionDate"]')).toHaveValue("2026-11-25");
});

Then("{string} 沒有被記下", async ({ world }: { world: FrontendWorld }, title: string) => {
  const records = await world.api<{ items: Array<{ transaction?: { title: string } | null }> }>("GET", "/records", { query: { q: title } });
  assert.equal(records.status, 200, `搜尋「${title}」失敗（${records.status}）`);
  assert.equal(records.body.items.filter((item) => item.transaction?.title === title).length, 0, `「${title}」不應被記下`);
});
