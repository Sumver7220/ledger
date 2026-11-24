// 權威 DSL：specs/truth/features/backend/資料匯入與備份/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { apiRequest, testEndpoint, type ApiResponse } from "../support/api-client";
import { changedTables, takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { parseMonth } from "../../shared/parse";
import { buildPrototypeBackup } from "../../shared/files/backup";
import { parseAmount } from "../../shared/parse";

// T264 `資料匯入寫入第 {筆數} 筆收支時系統會失敗`
// 設定測試伺服器在第 N 次寫入故障檢查時失敗；確認匯入步驟負責消耗此故障。
Given("資料匯入寫入第 {int} 筆收支時系統會失敗", async function (writeNumber: number) {
  const response = await testEndpoint("PUT", "fault", { failOnWrite: writeNumber });
  assert.equal(response.status, 200, "設定資料匯入寫入故障應成功");
  assert.deepEqual(await response.json(), { armed: true, failOnWrite: writeNumber }, "測試伺服器應回報指定的故障寫入次數");
});

// T256 `"{使用者}" 從原型匯出的備份包含：`
// 依 DSL DataTable 產生原型格式合成備份，只準備檔案並回寫 world.backupFiles.prototype。
Given("{string} 從原型匯出的備份包含：", async function (this: LedgerWorld, userName: string, table: DataTable) {
  await this.user(userName);
  const rows = table.hashes();
  const values = new Map(rows.map(({ 內容, "數量或說明": 說明 }) => [內容, 說明]));
  const supported = new Set(["收支", "共用預算", "固定支出", "分期", "無法辨識"]);
  for (const { 內容 } of rows) assert.ok(supported.has(內容), `不支援的原型備份內容「${內容}」`);

  const txDescription = values.get("收支");
  const txMatch = txDescription?.match(/^(\d+)\s*筆[，,]\s*合計\s*([\d,]+)$/);
  const transactions = txMatch
    ? (() => {
        const count = Number(txMatch[1]);
        const total = parseAmount(txMatch[2]!);
        assert.ok(Number.isSafeInteger(count) && count > 0, "原型備份收支筆數必須大於 0");
        const baseAmount = Math.floor(total / count);
        const remainder = total - baseAmount * count;
        return Array.from({ length: count }, (_, index) => {
          const month = Math.floor((index * 10) / count) + 1;
          return {
            id: randomUUID(),
            amount: baseAmount + (index < remainder ? 1 : 0),
            title: `原型收支 ${index + 1}`,
            category: "餐飲",
            method: "信用卡",
            source: "主要信用卡",
            date: `2026-${String(month).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`,
            kind: "expense",
          };
        });
      })()
    : [];

  let budgets: unknown = null;
  const budgetMatch = values.get("共用預算")?.match(/餐飲\s*([\d,]+)/);
  if (budgetMatch) budgets = { total: 0, categories: { 餐飲: parseAmount(budgetMatch[1]!) } };

  const recurringMatch = values.get("固定支出")?.match(/^"?(.+?)"?\s*每月\s*([\d,]+)$/);
  const rec = recurringMatch
    ? [{ title: recurringMatch[1]!.replace(/^"|"$/g, ""), amount: parseAmount(recurringMatch[2]!), day: 25, kind: "固定支出" }]
    : [];

  const installmentMatch = values.get("分期")?.match(/^"?(.+?)"?\s*標示目前第\s*(\d+)\s*期$/);
  const inst = installmentMatch
    ? [{ title: installmentMatch[1]!.replace(/^"|"$/g, ""), amount: 1000, total: 12, part: Number(installmentMatch[2]) }]
    : [];

  const backup = JSON.parse(buildPrototypeBackup({ tx: transactions, rec, inst, budgets })) as Record<string, unknown>;
  const unknownCount = Number(values.get("無法辨識")?.match(/(\d+)/)?.[1] ?? 0);
  for (let index = 0; index < unknownCount; index += 1) backup[`unknown_${index + 1}`] = "未知原型欄位";
  this.backupFiles.prototype = JSON.stringify(backup);
});

async function uploadFullBackup(user: Awaited<ReturnType<LedgerWorld["user"]>>, count: number, total: number) {
  const exported = await apiRequest("GET", "/backup", { cookie: user.cookie });
  assert.equal(exported.status, 200, `產生完整備份 fixture 失敗：${JSON.stringify(exported.body)}`);
  const backup = structuredClone(exported.body) as Record<string, unknown>;
  const originalTransactions = backup.transactions as Array<Record<string, unknown>>;
  assert.ok(originalTransactions.length > 0, "測試帳本沒有可複用的收支備份列");
  const baseAmount = Math.floor(total / count);
  backup.transactions = Array.from({ length: count }, (_, index) => ({
    ...originalTransactions[index % originalTransactions.length],
    transaction_id: randomUUID(),
    amount: baseAmount + (index === count - 1 ? total - baseAmount * count : 0),
    title: `備份收支 ${index + 1}`,
  }));
  const form = new FormData();
  form.set("kind", "full_backup");
  form.set("file", new Blob([JSON.stringify(backup)], { type: "application/json" }), "personal-ledger-backup.json");
  return apiRequest("POST", "/data-imports", { cookie: user.cookie, rawBody: form });
}

Given("{string} 的帳本有 {amount} 筆收支，合計 {amount}", async function (this: LedgerWorld, userName: string, count: number, total: number) {
  const user = await this.user(userName);
  const settings = await apiRequest("GET", "/settings", { cookie: user.cookie });
  assert.equal(settings.status, 200, `讀取帳本預設值失敗：${JSON.stringify(settings.body)}`);
  const categoryId: string | undefined = settings.body?.categories?.find((item: { name: string; kind: string; archived: boolean }) => item.name === "餐飲" && item.kind === "expense" && !item.archived)?.categoryId;
  const paymentSourceId: string | undefined = settings.body?.paymentSources?.find((item: { archived: boolean }) => !item.archived)?.paymentSourceId;
  assert.ok(categoryId && paymentSourceId, "測試帳本缺少預設支出分類或付款來源");
  const baseAmount = Math.floor(total / count);
  const remainder = total - baseAmount * count;
  for (let index = 0; index < count; index += 1) {
    const transactionResponse: ApiResponse<unknown> = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      body: {
        kind: "expense",
        amount: baseAmount + (index === count - 1 ? remainder : 0),
        title: `匯入前支出 ${index + 1}`,
        transactionDate: `2026-10-${String((index % 28) + 1).padStart(2, "0")}`,
        categoryId,
        paymentSourceId,
        paymentMethod: "cash",
      },
    });
    assert.equal(transactionResponse.status, 201, `建立備份前收支失敗：${JSON.stringify(transactionResponse.body)}`);
  }

  const seeded = await query<{ count: number; total: number }>(
    `SELECT count(*)::int AS count, COALESCE(sum(amount), 0)::int AS total
       FROM transactions
      WHERE ledger_id = $1 AND title LIKE $2`,
    [user.ledgerId, "匯入前支出 %"],
  );
  assert.deepEqual(seeded[0], { count, total }, "匯入前收支筆數或金額與 Given 不符");
});

When("{string} 查看一個不存在的資料匯入作業", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", `/data-imports/${randomUUID()}`, { cookie: user.cookie });
});

When("{string} 上傳一份含有負金額交易的完整備份", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  const backup = {
    format: "personal-ledger-backup",
    schemaVersion: 2,
    exportedAt: "2026-11-25T02:00:00.000Z",
    ledger: {}, categories: [], paymentSources: [], counterparties: [],
    transactions: [{ transactionId: randomUUID(), kind: "expense", amount: -100, title: "損壞交易", transactionDate: "2026-11-01" }],
    refunds: [], debts: [], settlements: [], budgets: [], plans: [], statementImports: [],
  };
  const form = new FormData();
  form.set("kind", "full_backup");
  form.set("file", new Blob([JSON.stringify(backup)], { type: "application/json" }), "damaged-backup.json");
  this.lastResponse = await apiRequest("POST", "/data-imports", { cookie: user.cookie, rawBody: form });
  const body = this.lastResponse.body as { error?: { details?: { importId?: string } } };
  this.memo.dataImportId = body?.error?.details?.importId;
});

When("{string} 上傳一份內含收支 {amount} 筆、合計 {amount} 的完整備份", async function (this: LedgerWorld, userName: string, count: number, total: number) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await uploadFullBackup(user, count, total);
  const body = this.lastResponse.body as { importId?: string };
  this.memo.dataImportId = body?.importId;
});

Given("{string} 已上傳一份內含收支 {amount} 筆、合計 {amount} 的完整備份", async function (this: LedgerWorld, userName: string, count: number, total: number) {
  const world = this as LedgerWorld & {
    dataImports?: { current?: { id: string; kind: string; status: string } };
  };
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  const response = await uploadFullBackup(user, count, total);
  assert.equal(response.status, 201, `上傳完整備份失敗：${JSON.stringify(response.body)}`);
  const importId = (response.body as { importId?: string })?.importId;
  assert.ok(importId, "完整備份預覽回應缺少作業識別");

  const [importRow] = await query<{ kind: string; status: string }>(
    `SELECT kind::text AS kind, status::text AS status
       FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(importRow, `找不到完整備份匯入作業 ${importId}`);
  assert.equal(importRow.kind, "full_backup", "匯入作業類型應為 full_backup");
  assert.equal(importRow.status, "previewing", "完整備份上傳後應停留在預覽中");

  const afterSnapshot = await takeSnapshot(user.ledgerId);
  const changedLedgerTables = changedTables(this.beforeSnapshot, afterSnapshot).filter((table) => table !== "data_imports");
  assert.deepEqual(changedLedgerTables, [], `完整備份預覽不應改變帳本資料；變更表：${changedLedgerTables.join(", ")}`);

  this.memo.dataImportId = importId;
  this.lastResponse = response;
  world.dataImports ??= {};
  world.dataImports.current = { id: importId, kind: importRow.kind, status: importRow.status };
});

// T261 `"{使用者}" 已取消這次資料匯入`
// 取消目前預覽中的匯入作業，並確認權威狀態已記為 cancelled。
Given("{string} 已取消這次資料匯入", async function (this: LedgerWorld, userName: string) {
  const world = this as LedgerWorld & {
    dataImports?: { current?: { id: string; kind: string; status: string } };
  };
  const user = await world.user(userName);
  const importId = world.dataImports?.current?.id ?? world.memo.dataImportId;
  assert.equal(typeof importId, "string", "沒有可取消的匯入作業（world.dataImports.current）");
  const response = await apiRequest("POST", `/data-imports/${importId}/cancel`, { cookie: user.cookie });
  assert.equal(response.status, 200, `取消匯入作業失敗：${JSON.stringify(response.body)}`);

  const [cancelled] = await query<{ status: string }>(
    `SELECT status FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(cancelled, `找不到資料匯入作業 ${importId}`);
  assert.equal(cancelled.status, "cancelled", "資料匯入作業狀態應為 cancelled");
  world.lastResponse = response;
  const current = world.dataImports?.current;
  if (current && current.id === importId) current.status = cancelled.status;
});

// T262 `"{使用者}" 已完成這份原型備份的匯入`
// 依 DSL 的固定選擇上傳並確認原型備份，驗證作業完成與 120 筆收支落地。
Given("{string} 已完成這份原型備份的匯入", async function (this: LedgerWorld, userName: string) {
  const world = this as LedgerWorld & {
    backupFiles: { prototype?: string };
    dataImports?: {
      current?: { id: string; kind: string; status: string };
      completed?: { id: string; kind: string; status: string };
    };
  };
  const user = await world.user(userName);
  const prototypeBackup = world.backupFiles?.prototype;
  assert.ok(typeof prototypeBackup === "string", "尚未準備原型備份檔（world.backupFiles.prototype）");

  const uploaded = await uploadPrototypeBackup(user, prototypeBackup);
  assert.equal(uploaded.status, 201, `上傳原型備份失敗：${JSON.stringify(uploaded.body)}`);
  const importId = (uploaded.body as { importId?: string }).importId;
  assert.ok(importId, "原型備份預覽回應缺少 importId");
  const [preview] = await query<{ version: number; kind: string; status: string }>(
    `SELECT version, kind, status FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(preview, `找不到原型備份匯入作業 ${importId}`);
  assert.equal(preview.kind, "prototype");
  assert.equal(preview.status, "previewing");

  const choices = {
    budgetMonth: "2026-10",
    plans: [
      { legacyKey: "手機", include: true, startMonth: "2026-08", processedPeriods: 2 },
      { legacyKey: "影音訂閱", include: true, startMonth: "2026-01" },
    ],
  };
  const selected = await apiRequest("PUT", `/data-imports/${importId}/choices`, {
    cookie: user.cookie,
    ifMatch: preview.version,
    body: choices,
  });
  assert.equal(selected.status, 200, `保存原型匯入選擇失敗：${JSON.stringify(selected.body)}`);

  const confirmed = await apiRequest("POST", `/data-imports/${importId}/confirm`, { cookie: user.cookie });
  assert.equal(confirmed.status, 200, `確認原型資料匯入失敗：${JSON.stringify(confirmed.body)}`);
  const [completed] = await query<{ kind: string; status: string }>(
    `SELECT kind, status FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(completed, `找不到已完成的資料匯入作業 ${importId}`);
  assert.deepEqual(completed, { kind: "prototype", status: "completed" });

  const [totals] = await query<{ count: number; amount: number }>(
    `SELECT count(*)::int AS count, COALESCE(sum(amount), 0)::int AS amount
       FROM transactions WHERE ledger_id = $1`,
    [user.ledgerId],
  );
  assert.deepEqual(totals, { count: 120, amount: 85400 }, "匯入後帳本應有 120 筆收支，合計 85,400");

  world.lastResponse = confirmed;
  world.dataImports ??= {};
  world.dataImports.current = { id: importId, kind: completed.kind, status: completed.status };
  world.dataImports.completed = { id: importId, kind: completed.kind, status: completed.status };
  world.memo.dataImportId = importId;
});

// T263 `"{使用者}" 已再次以原型資料接續上傳同一份備份並完成選擇`
// 重用已完成匯入的同一備份建立新的預覽作業，保存固定選擇並回寫目前作業。
Given(
  "{string} 已再次以原型資料接續上傳同一份備份並完成選擇",
  async function (this: LedgerWorld, userName: string) {
    const world = this as LedgerWorld & {
      backupFiles: { prototype?: string };
      dataImports?: {
        current?: { id: string; kind: string; status: string };
        completed?: { id: string; kind: string; status: string };
      };
    };
    const user = await world.user(userName);
    const prototypeBackup = world.backupFiles?.prototype;
    assert.ok(typeof prototypeBackup === "string", "尚未準備原型備份檔（world.backupFiles.prototype）");
    assert.equal(world.dataImports?.completed?.status, "completed", "必須先完成同一份原型備份的匯入");

    const uploaded = await uploadPrototypeBackup(user, prototypeBackup);
    assert.equal(uploaded.status, 201, `再次上傳原型備份失敗：${JSON.stringify(uploaded.body)}`);
    const importId = (uploaded.body as { importId?: string }).importId;
    assert.ok(importId, "再次上傳原型備份回應缺少 importId");
    const [preview] = await query<{ version: number; kind: string; status: string }>(
      `SELECT version, kind, status FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, importId],
    );
    assert.ok(preview, `找不到再次上傳建立的匯入作業 ${importId}`);
    assert.deepEqual({ kind: preview.kind, status: preview.status }, { kind: "prototype", status: "previewing" });

    const choices = {
      budgetMonth: "2026-10",
      plans: [
        { legacyKey: "手機", include: true, startMonth: "2026-08", processedPeriods: 2 },
        { legacyKey: "影音訂閱", include: true, startMonth: "2026-01" },
      ],
    };
    const selected = await apiRequest("PUT", `/data-imports/${importId}/choices`, {
      cookie: user.cookie,
      ifMatch: preview.version,
      body: choices,
    });
    assert.equal(selected.status, 200, `保存再次匯入的選擇失敗：${JSON.stringify(selected.body)}`);

    const [saved] = await query<{ choices: unknown }>(
      `SELECT choices FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, importId],
    );
    assert.ok(saved, `找不到再次匯入作業 ${importId}`);
    assert.deepEqual(saved.choices, choices, "再次匯入作業未保存完整選擇");

    world.lastResponse = selected;
    world.dataImports ??= {};
    world.dataImports.current = { id: importId, kind: preview.kind, status: preview.status };
    world.memo.dataImportId = importId;
  },
);

When("{string} 取消這次資料匯入", async function (this: LedgerWorld, userName: string) {
  const world = this as LedgerWorld & {
    dataImports?: { current?: { id: string; kind: string; status: string } };
  };
  const user = await world.user(userName);
  world.beforeSnapshot = await takeSnapshot(user.ledgerId);
  const importId = world.dataImports?.current?.id ?? world.memo.dataImportId;
  assert.equal(typeof importId, "string", "沒有可取消的匯入作業");
  const [before] = await query<{ status: string }>(
    "SELECT status FROM data_imports WHERE ledger_id = $1 AND import_id = $2",
    [user.ledgerId, importId],
  );
  assert.ok(before, `找不到要取消的資料匯入作業 ${importId}`);

  world.lastResponse = await apiRequest("POST", `/data-imports/${importId}/cancel`, { cookie: user.cookie });
  const [after] = await query<{ status: string }>(
    "SELECT status FROM data_imports WHERE ledger_id = $1 AND import_id = $2",
    [user.ledgerId, importId],
  );
  assert.ok(after, `取消後找不到資料匯入作業 ${importId}`);
  if (world.lastResponse.status >= 200 && world.lastResponse.status < 300) {
    assert.equal(after.status, "cancelled", "取消成功後資料匯入作業應為 cancelled");
    if (world.dataImports?.current) world.dataImports.current.status = after.status;
  } else {
    assert.equal(after.status, before.status, "取消失敗時資料匯入作業狀態應維持不變");
    const afterSnapshot = await takeSnapshot(user.ledgerId);
    const changedLedgerTables = changedTables(world.beforeSnapshot, afterSnapshot).filter((table) => table !== "data_imports");
    assert.deepEqual(changedLedgerTables, [], `取消失敗不應改變帳本資料；變更表：${changedLedgerTables.join(", ")}`);
  }
});

// T284 `分期 "{名稱}" 的第 {起期} 期與第 {迄期} 期以接續標記為已入帳，沒有入帳交易`
// 以 GET /plans/{planId} 與 plan_periods 權威資料確認接續期為 carried_over，且沒有交易連結。
Then(
  '分期 {string} 的第 {amount} 期與第 {amount} 期以接續標記為已入帳，沒有入帳交易',
  async function (this: LedgerWorld, planName: string, firstSequence: number, lastSequence: number) {
    assert.ok(Number.isInteger(firstSequence) && firstSequence > 0, `起期不正確：${firstSequence}`);
    assert.ok(Number.isInteger(lastSequence) && lastSequence >= firstSequence, `迄期不正確：${lastSequence}`);

    const user = await this.user();
    const [plan] = await query<{ plan_id: string }>(
      `SELECT plan_id FROM plans
        WHERE ledger_id = $1 AND name = $2 AND kind = 'installment'
        ORDER BY created_at DESC LIMIT 1`,
      [user.ledgerId, planName],
    );
    assert.ok(plan, `找不到分期「${planName}」`);

    const response = await apiRequest("GET", `/plans/${plan.plan_id}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `查看分期「${planName}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const periods = response.body?.periods as Array<{
      sequence: number;
      status: string;
      postingMethod: string | null;
      transactionId: string | null;
    }> | undefined;
    assert.ok(Array.isArray(periods), `GET /plans/${plan.plan_id} 回應缺少 periods`);
    const expectedSequences = Array.from({ length: lastSequence - firstSequence + 1 }, (_, index) => firstSequence + index);
    const actualPeriods = periods
      .filter((period) => expectedSequences.includes(period.sequence))
      .sort((a, b) => a.sequence - b.sequence);
    assert.equal(actualPeriods.length, expectedSequences.length, `GET /plans/${plan.plan_id} 缺少指定期別`);
    assert.deepEqual(
      actualPeriods.map(({ sequence, status, postingMethod, transactionId }) => ({ sequence, status, postingMethod, transactionId })),
      expectedSequences.map((sequence) => ({ sequence, status: "posted", postingMethod: "carried_over", transactionId: null })),
      `GET /plans/${plan.plan_id} 的接續期應標記已入帳且沒有交易`,
    );

    const stored = await query<{
      sequence: number;
      status: string;
      posting_method: string | null;
      transaction_id: string | null;
    }>(
      `SELECT sequence, status::text AS status, posting_method::text AS posting_method, transaction_id
         FROM plan_periods
        WHERE ledger_id = $1 AND plan_id = $2 AND sequence = ANY($3::int[])
        ORDER BY sequence`,
      [user.ledgerId, plan.plan_id, expectedSequences],
    );
    assert.deepEqual(
      stored.map(({ sequence, status, posting_method, transaction_id }) => ({ sequence, status, postingMethod: posting_method, transactionId: transaction_id })),
      expectedSequences.map((sequence) => ({ sequence, status: "posted", postingMethod: "carried_over", transactionId: null })),
      `plan_periods 中分期「${planName}」的接續期狀態不符`,
    );
  },
);

When("{string} 確認這次資料匯入", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  const importId = (this as LedgerWorld & { dataImports?: { current?: { id: string } } }).dataImports?.current?.id ?? this.memo.dataImportId;
  assert.equal(typeof importId, "string", "沒有可確認的匯入作業");
  const [importRow] = await query<{ version: number }>(
    "SELECT version FROM data_imports WHERE ledger_id = $1 AND import_id = $2",
    [user.ledgerId, importId],
  );
  assert.ok(importRow, `找不到要確認的資料匯入作業 ${importId}`);
  this.lastResponse = await apiRequest("POST", `/data-imports/${importId}/confirm`, {
    cookie: user.cookie,
    ifMatch: importRow.version,
  });
});

Given("{string} 的帳本另有分類、付款來源、對象、代墊與退款、往來與結清、月預算、固定與分期、帳單匯入批次各至少一筆", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const settings = await apiRequest("GET", "/settings", { cookie: user.cookie });
  const categoryId = settings.body?.categories?.find((item: { kind: string; archived: boolean }) => item.kind === "expense" && !item.archived)?.categoryId;
  const sourceId = settings.body?.paymentSources?.find((item: { archived: boolean }) => !item.archived)?.paymentSourceId;
  assert.ok(categoryId && sourceId, "測試帳本缺少支出分類或付款來源");
  const [transaction] = await query<{ transaction_id: string }>("SELECT transaction_id FROM transactions WHERE ledger_id = $1 ORDER BY transaction_date LIMIT 1", [user.ledgerId]);
  assert.ok(transaction, "匯出測試需要至少一筆原始收支");

  const counterpartyId = randomUUID();
  await query("INSERT INTO counterparties (counterparty_id, ledger_id, name) VALUES ($1, $2, $3)", [counterpartyId, user.ledgerId, "匯出測試對象"]);
  const splitId = randomUUID();
  await query(
    `INSERT INTO transactions (transaction_id, ledger_id, kind, transaction_date, title, category_id, payment_method, payment_source_id, amount, payment_total, created_via, updated_at)
     VALUES ($1, $2, 'split_payment', '2026-11-05', '匯出測試代墊', $3, 'credit_card', $4, 400, 1000, 'web', now())`,
    [splitId, user.ledgerId, categoryId, sourceId],
  );
  const advancedDebtId = randomUUID();
  await query(
    `INSERT INTO debts (debt_id, ledger_id, counterparty_id, direction, original_amount, occurred_on, source_transaction_id, created_via, updated_at)
     VALUES ($1, $2, $3, 'advanced', 600, '2026-11-05', $4, 'web', now())`,
    [advancedDebtId, user.ledgerId, counterpartyId, splitId],
  );
  await query(
    `INSERT INTO settlements (settlement_id, ledger_id, debt_id, settled_on, amount, created_via, updated_at)
     VALUES ($1, $2, $3, '2026-11-10', 100, 'web', now())`,
    [randomUUID(), user.ledgerId, advancedDebtId],
  );
  await query(
    `INSERT INTO refunds (refund_id, ledger_id, transaction_id, refund_date, amount, self_amount, created_via, updated_at)
     VALUES ($1, $2, $3, '2026-11-12', 10, 10, 'web', now())`,
    [randomUUID(), user.ledgerId, splitId],
  );

  const budgetId = randomUUID();
  await query(
    `INSERT INTO monthly_budgets (budget_id, ledger_id, month, total_budget, expected_income, updated_at)
     VALUES ($1, $2, '2026-11-01', 5000, 10000, now())`,
    [budgetId, user.ledgerId],
  );
  await query(
    "INSERT INTO category_budgets (category_budget_id, ledger_id, budget_id, category_id, amount) VALUES ($1, $2, $3, $4, 3000)",
    [randomUUID(), user.ledgerId, budgetId, categoryId],
  );

  for (const [kind, name] of [["fixed", "匯出固定計畫"], ["installment", "匯出分期計畫"]]) {
    const planId = randomUUID();
    const plannedAmount = kind === "fixed" ? 100 : null;
    const totalAmount = kind === "installment" ? 1200 : null;
    const totalPeriods = kind === "installment" ? 12 : null;
    await query(
      `INSERT INTO plans (plan_id, ledger_id, kind, name, category_id, payment_source_id, payment_method, status, days_of_month, start_month, planned_amount, total_amount, total_periods, updated_at)
       VALUES ($1, $2, $3::plan_kind, $4, $5, $6, 'cash', 'active', ARRAY[5], '2026-11-01', $7, $8, $9, now())`,
      [planId, user.ledgerId, kind, name, categoryId, sourceId, plannedAmount, totalAmount, totalPeriods],
    );
    await query(
      `INSERT INTO plan_status_changes (change_id, ledger_id, plan_id, status, effective_month) VALUES ($1, $2, $3, 'active', '2026-11-01')`,
      [randomUUID(), user.ledgerId, planId],
    );
    await query(
      `INSERT INTO plan_periods (period_id, ledger_id, plan_id, sequence, period_month, due_date, planned_amount, status, updated_at)
       VALUES ($1, $2, $3, 1, '2026-11-01', '2026-11-05', 100, 'pending', now())`,
      [randomUUID(), user.ledgerId, planId],
    );
  }

  const batchId = randomUUID();
  await query(
    `INSERT INTO statement_imports (batch_id, ledger_id, payment_source_id, file_name, file_fingerprint, raw_content, detected_columns, column_mapping, status, row_count, confirmed_at)
     VALUES ($1, $2, $3, 'export.csv', repeat('a', 64), 'date,amount,description', '["date","amount","description"]', '{"date":"date","amount":"amount","description":"description"}', 'confirmed', 1, now())`,
    [batchId, user.ledgerId, sourceId],
  );
  await query(
    `INSERT INTO statement_import_rows (row_id, ledger_id, batch_id, payment_source_id, row_number, row_key, raw_cells, transaction_date, amount, nature, description, status, updated_at)
     VALUES ($1, $2, $3, $4, 1, 'row-1', '{"date":"2026-11-12","amount":"30","description":"測試帳單列"}', '2026-11-12', 30, 'charge', '測試帳單列', 'pending', now())`,
    [randomUUID(), user.ledgerId, batchId, sourceId],
  );
});

When("{string} 匯出完整備份", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", "/backup", { cookie: user.cookie });
});

Then("這次資料匯入作業的狀態為 {string}", async function (this: LedgerWorld, expectedStatus: string) {
  const user = await this.user();
  const importId = this.memo.dataImportId;
  assert.equal(typeof importId, "string", "匯入回應沒有提供作業識別");
  const response = await apiRequest("GET", `/data-imports/${importId}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `讀取匯入作業失敗：${JSON.stringify(response.body)}`);
  const statusMap: Record<string, string> = { 預覽中: "previewing", 已取消: "cancelled", 已拒絕: "rejected", 已完成: "completed" };
  assert.equal(response.body?.status, statusMap[expectedStatus], "匯入作業狀態不符");
});

// T276 `匯入預覽如下：`
// 比對上傳回應中的各類預覽摘要，並以 GET /data-imports 再讀同一份權威資料。
Then("匯入預覽如下：", async function (this: LedgerWorld, table: DataTable) {
  const world = this as LedgerWorld & { dataImports?: { current?: { id?: string } } };
  const user = await this.user();
  const response = this.lastResponse;
  assert.ok(response, "尚未執行資料匯入預覽");
  assert.equal(response.status, 201, `建立資料匯入預覽失敗：${JSON.stringify(response.body)}`);

  const importId = world.dataImports?.current?.id ?? this.memo.dataImportId ?? response.body?.importId;
  assert.equal(typeof importId, "string", "預覽回應沒有提供資料匯入作業識別");
  const preview = response.body?.preview as {
    transactions?: { count?: number; expenseTotal?: number; incomeTotal?: number };
    plans?: Array<{ kind?: string }>;
    budget?: unknown;
    unrecognized?: unknown[];
  } | undefined;
  assert.ok(preview, "預覽回應缺少 preview");
  const transactions = preview.transactions;
  assert.ok(transactions, "預覽回應缺少收支摘要");
  const plans = preview.plans ?? [];
  const actual: Record<string, string> = {
    狀態: ({ previewing: "預覽中", completed: "已完成", cancelled: "已取消", rejected: "已拒絕" } as Record<string, string>)[String(response.body?.status)] ?? String(response.body?.status),
    收支: `${transactions.count} 筆，合計 ${Number(transactions.expenseTotal ?? 0) + Number(transactions.incomeTotal ?? 0)}`,
    固定支出: `${plans.filter((plan) => plan.kind === "fixed").length} 項`,
    分期: `${plans.filter((plan) => plan.kind === "installment").length} 項`,
    預算: `${preview.budget ? 1 : 0} 組`,
    無法辨識: `${preview.unrecognized?.length ?? 0} 項`,
  };
  const expected = Object.fromEntries(table.hashes().map(({ 項目, 值 }) => [項目, 值]));
  for (const [item, value] of Object.entries(expected)) {
    assert.ok(Object.hasOwn(actual, item), `不支援的預覽項目「${item}」`);
    if (item === "收支") {
      const match = value.match(/^([\d,]+) 筆，合計 ([\d,]+)$/);
      assert.ok(match, `收支預覽格式不正確：「${value}」`);
      assert.equal(transactions.count, parseAmount(match[1]!), "匯入預覽的收支筆數不符");
      assert.equal(
        Number(transactions.expenseTotal ?? 0) + Number(transactions.incomeTotal ?? 0),
        parseAmount(match[2]!),
        "匯入預覽的收支金額合計不符",
      );
      continue;
    }
    assert.equal(actual[item], value, `匯入預覽的「${item}」不符`);
  }

  const reread = await apiRequest("GET", `/data-imports/${importId}`, { cookie: user.cookie });
  assert.equal(reread.status, 200, `重新讀取資料匯入預覽失敗：${JSON.stringify(reread.body)}`);
  assert.deepEqual(reread.body?.preview, response.body?.preview, "重新讀取的預覽內容與上傳回應不一致");
  assert.equal(reread.body?.status, response.body?.status, "重新讀取的作業狀態與上傳回應不一致");
});

// T277 `匯入預覽列出待選擇事項 "{事項一}"、"{事項二}"、"{事項三}"`
// 確認原型匯入預覽要求選取預算套用月份與各計畫進度／起始月份，且只列出指定三項。
Then(
  '匯入預覽列出待選擇事項 {string}、{string}、{string}',
  async function (this: LedgerWorld, first: string, second: string, third: string) {
    const response = this.lastResponse;
    assert.ok(response, "尚未執行資料匯入預覽");
    assert.equal(response.status, 201, `建立資料匯入預覽失敗：${JSON.stringify(response.body)}`);
    assert.deepEqual(
      response.body?.pendingChoices,
      [first, second, third],
      "匯入預覽的待選擇事項不符或順序錯誤",
    );
  },
);

// T280 `匯入預覽標示 "{標示}"`
// 將「此批資料已匯入」對應到 API 的 alreadyImported 權威旗標，並重新讀取作業確認。
Then('匯入預覽標示 {string}', async function (this: LedgerWorld, expectedLabel: string) {
  assert.equal(expectedLabel, "此批資料已匯入", `不支援的匯入預覽標示「${expectedLabel}」`);
  const world = this as LedgerWorld & { dataImports?: { current?: { id?: string } } };
  const user = await this.user();
  const lastResponse = this.lastResponse;
  assert.ok(lastResponse, "尚未執行資料匯入預覽");
  assert.equal(lastResponse.status, 201, `建立資料匯入預覽失敗：${JSON.stringify(lastResponse.body)}`);
  const importId = world.dataImports?.current?.id ?? lastResponse.body?.importId;
  assert.equal(typeof importId, "string", "預覽回應沒有提供資料匯入作業識別");

  const preview = await apiRequest("GET", `/data-imports/${importId}`, { cookie: user.cookie });
  assert.equal(preview.status, 200, `重新讀取資料匯入預覽失敗：${JSON.stringify(preview.body)}`);
  assert.equal(preview.body?.alreadyImported, true, "預覽未標示此來源指紋已完成過匯入");
});

Then("匯入預覽提示 {string}", async function (this: LedgerWorld, expectedMessage: string) {
  const user = await this.user();
  const importId = this.memo.dataImportId;
  assert.equal(typeof importId, "string", `上傳備份沒有建立預覽作業：${JSON.stringify(this.lastResponse?.body)}`);
  const response = await apiRequest("GET", `/data-imports/${importId}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `讀取備份預覽失敗：${JSON.stringify(response.body)}`);
  assert.equal(response.body?.preview?.replaceSummary?.message, expectedMessage);
});

Then("帳本有收支 {amount} 筆，合計 {amount}", async function (this: LedgerWorld, expectedCount: number, expectedTotal: number) {
  const user = await this.user();
  const [actual] = await query<{ count: number; total: string }>(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::text AS total
       FROM transactions WHERE ledger_id = $1`,
    [user.ledgerId],
  );
  assert.equal(actual.count, expectedCount, "帳本收支筆數不符");
  assert.equal(Number(actual.total), expectedTotal, "帳本收支金額合計不符");

  const [expenses, income] = await Promise.all([
    apiRequest("GET", "/records", { cookie: user.cookie, query: { recordType: "expense" } }),
    apiRequest("GET", "/records", { cookie: user.cookie, query: { recordType: "income" } }),
  ]);
  assert.equal(expenses.status, 200, `重新讀取支出紀錄失敗：${JSON.stringify(expenses.body)}`);
  assert.equal(income.status, 200, `重新讀取收入紀錄失敗：${JSON.stringify(income.body)}`);
  const recordCount = Number(expenses.body?.count) + Number(income.body?.count);
  const recordTotal =
    Number(expenses.body?.totals?.expense ?? 0) +
    Number(expenses.body?.totals?.refunds ?? 0) +
    Number(income.body?.totals?.income ?? 0);
  assert.equal(recordCount, expectedCount, "GET /records 全期間收支筆數不符");
  assert.equal(recordTotal, expectedTotal, "GET /records 全期間收支金額合計不符");
});

Then("原本的 {amount} 筆收支不再保留", async function (this: LedgerWorld, expectedCount: number) {
  const before = this.beforeSnapshot;
  assert.ok(before, "缺少還原前快照");
  const originalIds = before.transactions.map((transaction) => String(transaction.transaction_id));
  assert.equal(originalIds.length, expectedCount, "還原前快照的交易筆數不符");
  if (originalIds.length === 0) return;
  const user = await this.user();
  const [remaining] = await query<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM transactions WHERE ledger_id = $1 AND transaction_id = ANY($2::uuid[])",
    [user.ledgerId, originalIds],
  );
  assert.equal(remaining.count, 0, "還原後仍有原帳本交易");
});

Then("差異報告如下：", async function (this: LedgerWorld, table: DataTable) {
  const user = await this.user();
  const importId = this.memo.dataImportId;
  assert.equal(typeof importId, "string", "沒有可查詢差異報告的匯入作業");
  const response = await apiRequest("GET", `/data-imports/${importId}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `讀取差異報告失敗：${JSON.stringify(response.body)}`);
  const report = response.body?.diffReport;
  assert.ok(report, "匯入作業沒有差異報告");
  for (const row of table.hashes()) {
    const isCount = row["項目"] === "收支筆數";
    const source = isCount ? report.source.transactionCount : report.source.transactionTotal;
    const imported = isCount ? report.imported.transactionCount : report.imported.transactionTotal;
    assert.equal(source, Number(row["來源"].replaceAll(",", "")), `${row["項目"]}來源數值不符`);
    assert.equal(imported, Number(row["正式版"].replaceAll(",", "")), `${row["項目"]}正式版數值不符`);
    assert.equal(imported - source, Number(row["差異"].replaceAll(",", "")), `${row["項目"]}差異不符`);
  }
  assert.deepEqual(report.differences, [], "來源與正式版相同時差異報告應為空");
});

// T286 `差異報告列出 {數量} 項無法辨識的內容`
// 重新讀取已完成的匯入作業，並核對差異報告保存的無法辨識項目數量。
Then("差異報告列出 {int} 項無法辨識的內容", async function (this: LedgerWorld, expectedCount: number) {
  const user = await this.user();
  const importId = this.memo.dataImportId;
  assert.equal(typeof importId, "string", "沒有可查詢無法辨識項目的匯入作業");

  const response = await apiRequest("GET", `/data-imports/${importId}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `重新讀取差異報告失敗：${JSON.stringify(response.body)}`);
  const report = response.body?.diffReport;
  assert.ok(report, "匯入作業沒有差異報告");
  assert.ok(Array.isArray(report.unrecognized), "差異報告沒有無法辨識項目清單");
  assert.equal(report.unrecognized.length, expectedCount, "差異報告中的無法辨識項目數量不符");
});

// T287 `這次資料匯入保留了原始備份`
// 以資料庫原始 JSON 與上傳內容比對，並以 source_fingerprint 驗證接收的原始位元組雜湊未變。
Then("這次資料匯入保留了原始備份", async function (this: LedgerWorld) {
  const world = this as LedgerWorld & {
    backupFiles: { prototype?: string };
    dataImports?: { completed?: { id: string } };
  };
  const user = await world.user();
  const originalBackup = world.backupFiles?.prototype;
  assert.ok(typeof originalBackup === "string", "找不到原始上傳備份（world.backupFiles.prototype）");
  const importId = world.dataImports?.completed?.id ?? this.memo.dataImportId;
  assert.ok(typeof importId === "string", "找不到已完成的資料匯入作業識別");

  const [stored] = await query<{ source_fingerprint: string; original_content: unknown }>(
    `SELECT source_fingerprint, original_content
       FROM data_imports
      WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(stored, `找不到已完成的資料匯入作業 ${importId}`);
  const expectedFingerprint = createHash("sha256").update(Buffer.from(originalBackup, "utf8")).digest("hex");
  assert.equal(stored.source_fingerprint.trim(), expectedFingerprint, "資料匯入未保留上傳備份的原始位元組指紋");
  assert.deepEqual(stored.original_content, JSON.parse(originalBackup), "資料匯入保存的原始備份內容不一致");
});

Then("備份包含以下內容，且數量與帳本一致：", function (this: LedgerWorld, table: DataTable) {
  assert.equal(this.lastResponse?.status, 200, `匯出完整備份失敗：${JSON.stringify(this.lastResponse?.body)}`);
  const backup = this.lastResponse?.body as Record<string, unknown>;
  const before = this.beforeSnapshot;
  assert.ok(before, "缺少匯出前帳本快照");
  const counts: Record<string, number> = {
    分類: (backup.categories as unknown[]).length,
    付款來源: (backup.paymentSources as unknown[]).length,
    對象: (backup.counterparties as unknown[]).length,
    "收支（含分攤與退款）": (backup.transactions as unknown[]).length + (backup.refunds as unknown[]).length,
    "往來（含結清）": (backup.debts as unknown[]).length + (backup.settlements as unknown[]).length,
    月預算: (backup.budgets as unknown[]).length,
    "固定與分期（含各期）": (backup.plans as unknown[]).length + (backup.plans as Array<{ periods?: unknown[] }>).reduce((sum, plan) => sum + (plan.periods?.length ?? 0), 0),
    帳單匯入批次: (backup.statementImports as Array<{ rows?: unknown[] }>).length + (backup.statementImports as Array<{ rows?: unknown[] }>).reduce((sum, batch) => sum + (batch.rows?.length ?? 0), 0),
  };
  const expected: Record<string, number> = {
    分類: before.categories.length,
    付款來源: before.payment_sources.length,
    對象: before.counterparties.length,
    "收支（含分攤與退款）": before.transactions.length + before.refunds.length,
    "往來（含結清）": before.debts.length + before.settlements.length,
    月預算: before.monthly_budgets.length,
    "固定與分期（含各期）": before.plans.length + before.plan_periods.length,
    帳單匯入批次: before.statement_imports.length + before.statement_import_rows.length,
  };
  for (const { 內容 } of table.hashes()) {
    assert.equal(counts[內容], expected[內容], `備份「${內容}」筆數與帳本不符`);
    assert.ok(counts[內容] > 0, `備份「${內容}」測試資料至少應有一筆`);
  }
});

Then("備份格式為 {string}、版本 {int}", function (this: LedgerWorld, expectedFormat: string, expectedVersion: number) {
  const backup = this.lastResponse?.body as { format?: string; schemaVersion?: number };
  assert.equal(backup?.format, expectedFormat);
  assert.equal(backup?.schemaVersion, expectedVersion);
  assert.match(this.lastResponse?.headers.get("content-disposition") ?? "", /attachment; filename=/);
});

async function uploadPrototypeBackup(user: Awaited<ReturnType<LedgerWorld["user"]>>, content: string) {
  const form = new FormData();
  form.set("kind", "prototype");
  form.set("file", new Blob([content], { type: "application/json" }), "prototype-backup.json");
  return apiRequest("POST", "/data-imports", { cookie: user.cookie, rawBody: form });
}

// T257 `"{使用者}" 已以原型資料接續上傳這份備份`
// 使用 T256 準備的合成原型備份建立預覽作業，並確認帳務表沒有因此改變。
Given("{string} 已以原型資料接續上傳這份備份", async function (this: LedgerWorld, userName: string) {
  const world = this as LedgerWorld & {
    backupFiles: { prototype?: string };
    dataImports?: { current?: { id: string; kind: string; status: string } };
  };
  const user = await world.user(userName);
  const prototypeBackup = world.backupFiles?.prototype;
  assert.ok(typeof prototypeBackup === "string", "尚未準備原型備份檔（world.backupFiles.prototype）");

  const before = await takeSnapshot(user.ledgerId);
  world.beforeSnapshot = before;
  const response = await uploadPrototypeBackup(user, prototypeBackup);
  assert.equal(response.status, 201, `上傳原型備份失敗：${JSON.stringify(response.body)}`);

  const importId = (response.body as { importId?: string }).importId;
  assert.ok(importId, "原型備份預覽回應缺少 importId");
  const [importRow] = await query<{ import_id: string; ledger_id: string; kind: string; status: string }>(
    `SELECT import_id, ledger_id, kind, status FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(importRow, "原型備份應在 data_imports 建立預覽作業");
  assert.deepEqual(
    { importId: importRow.import_id, ledgerId: importRow.ledger_id, kind: importRow.kind, status: importRow.status },
    { importId, ledgerId: user.ledgerId, kind: "prototype", status: "previewing" },
  );

  const after = await takeSnapshot(user.ledgerId);
  const changedLedgerTables = Object.keys(before).filter(
    (table) => table !== "data_imports" && table !== "data_import_mappings" &&
      JSON.stringify(before[table as keyof typeof before]) !== JSON.stringify(after[table as keyof typeof after]),
  );
  assert.deepEqual(changedLedgerTables, [], `原型備份預覽不得改變帳本資料：${changedLedgerTables.join(", ")}`);

  world.lastResponse = response;
  world.dataImports ??= {};
  world.dataImports.current = { id: importId, kind: importRow.kind, status: importRow.status };
  world.memo.dataImportId = importId;
});

// T268 `"{使用者}" 以原型資料接續上傳這份備份`
// 以 prototype 類型上傳備份，驗證建立預覽作業且帳本資料未被改動。
When("{string} 以原型資料接續上傳這份備份", async function (this: LedgerWorld, userName: string) {
  const world = this as LedgerWorld & {
    backupFiles: { prototype?: string };
    dataImports?: { current?: { id: string; kind: string; status: string } };
  };
  const user = await world.user(userName);
  const prototypeBackup = world.backupFiles?.prototype;
  assert.ok(typeof prototypeBackup === "string", "尚未準備原型備份檔（world.backupFiles.prototype）");

  world.beforeSnapshot = await takeSnapshot(user.ledgerId);
  const response = await uploadPrototypeBackup(user, prototypeBackup);
  assert.equal(response.status, 201, `上傳原型備份失敗：${JSON.stringify(response.body)}`);

  const importId = (response.body as { importId?: string }).importId;
  assert.ok(importId, "原型備份預覽回應缺少 importId");
  const [importRow] = await query<{ import_id: string; kind: string; status: string }>(
    `SELECT import_id, kind, status FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(importRow, "原型備份應在 data_imports 建立預覽作業");
  assert.deepEqual(
    { importId: importRow.import_id, kind: importRow.kind, status: importRow.status },
    { importId, kind: "prototype", status: "previewing" },
  );

  const afterSnapshot = await takeSnapshot(user.ledgerId);
  const changedLedgerTables = Object.keys(world.beforeSnapshot).filter(
    (table) => table !== "data_imports" && table !== "data_import_mappings" &&
      JSON.stringify(world.beforeSnapshot?.[table as keyof typeof world.beforeSnapshot]) !==
        JSON.stringify(afterSnapshot[table as keyof typeof afterSnapshot]),
  );
  assert.deepEqual(changedLedgerTables, [], `原型備份預覽不得改變帳本資料：${changedLedgerTables.join(", ")}`);

  world.lastResponse = response;
  world.dataImports ??= {};
  world.dataImports.current = { id: importId, kind: importRow.kind, status: importRow.status };
});

// T258 `"{使用者}" 已以原型資料接續上傳這份備份，並完成以下選擇：`
// 上傳既有合成原型備份、一次保存 DataTable 全部選擇，並核對匯入作業權威狀態與選擇。
Given(
  "{string} 已以原型資料接續上傳這份備份，並完成以下選擇：",
  async function (this: LedgerWorld, userName: string, table: DataTable) {
    const world = this as LedgerWorld & {
      backupFiles: { prototype?: string };
      dataImports?: { current?: { id: string; kind: string; status: string } };
    };
    const user = await world.user(userName);
    const prototypeBackup = world.backupFiles?.prototype;
    assert.ok(typeof prototypeBackup === "string", "尚未準備原型備份檔（world.backupFiles.prototype）");

    const rows = table.hashes();
    assert.ok(rows.length > 0, "必須提供至少一項匯入選擇");
    let budgetMonth: string | undefined;
    const plans: Array<Record<string, string | number | boolean>> = [];
    for (const row of rows) {
      const item = row["事項"]?.trim();
      const selection = row["選擇"]?.trim();
      assert.ok(item && selection, "匯入選擇表格的事項與選擇不可空白");
      if (item === "預算套用月份") {
        budgetMonth = parseMonth(selection);
        continue;
      }

      const processed = /^已處理\s*(\d+)\s*期[，,]\s*(.+?)起$/.exec(selection);
      const startMonthText = processed?.[2] ?? /^(.+?)起$/.exec(selection)?.[1];
      assert.ok(startMonthText, `無法辨識「${item}」的匯入選擇：「${selection}」`);
      plans.push({
        legacyKey: item,
        include: true,
        startMonth: parseMonth(startMonthText),
        ...(processed ? { processedPeriods: Number(processed[1]) } : {}),
      });
    }

    const response = await uploadPrototypeBackup(user, prototypeBackup);
    assert.equal(response.status, 201, `上傳原型備份失敗：${JSON.stringify(response.body)}`);
    const importId = (response.body as { importId?: string }).importId;
    assert.ok(importId, "原型備份預覽回應缺少 importId");
    const [importRow] = await query<{ import_id: string; kind: string; status: string; version: number }>(
      `SELECT import_id, kind, status, version FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, importId],
    );
    assert.ok(importRow, "原型備份應在 data_imports 建立預覽作業");
    assert.equal(importRow.status, "previewing", "匯入選擇只能套用於預覽中的作業");

    const choices = { ...(budgetMonth ? { budgetMonth } : {}), plans };
    const choiceResponse = await apiRequest("PUT", `/data-imports/${importId}/choices`, {
      cookie: user.cookie,
      ifMatch: importRow.version,
      body: choices,
    });
    assert.equal(choiceResponse.status, 200, `保存原型匯入選擇失敗：${JSON.stringify(choiceResponse.body)}`);

    const [saved] = await query<{ kind: string; status: string; choices: unknown }>(
      `SELECT kind, status, choices FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, importId],
    );
    assert.ok(saved, "找不到已保存選擇的匯入作業");
    assert.equal(saved.kind, "prototype");
    assert.equal(saved.status, "previewing");
    assert.deepEqual(saved.choices, choices, "data_imports.choices 未保存整組選擇");

    world.lastResponse = choiceResponse;
    world.dataImports ??= {};
    world.dataImports.current = { id: importId, kind: saved.kind, status: saved.status };
    world.memo.dataImportId = importId;
  },
);

// T259 `"{使用者}" 已選擇共用預算套用到 {月份}`
// 只送預算月份選擇，並從 data_imports 確認選擇已保存。
Given(
  "{string} 已選擇共用預算套用到 {month}",
  async function (this: LedgerWorld, userName: string, monthText: string) {
    const world = this as LedgerWorld & {
      dataImports?: { current?: { id: string; kind: string; status: string } };
    };
    const user = await world.user(userName);
    const current = world.dataImports?.current;
    assert.ok(current?.id, "尚未建立目前的資料匯入作業（world.dataImports.current）");

    const [importRow] = await query<{ kind: string; status: string; version: number }>(
      `SELECT kind, status, version FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, current.id],
    );
    assert.ok(importRow, `找不到資料匯入作業 ${current.id}`);
    assert.equal(importRow.status, "previewing", "只有預覽中的作業可以選擇預算月份");

    const budgetMonth = parseMonth(monthText);
    const response = await apiRequest("PUT", `/data-imports/${current.id}/choices`, {
      cookie: user.cookie,
      ifMatch: importRow.version,
      body: { budgetMonth },
    });
    assert.equal(response.status, 200, `保存預算套用月份失敗：${JSON.stringify(response.body)}`);

    const [saved] = await query<{ choices: { budgetMonth?: string } | null }>(
      `SELECT choices FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, current.id],
    );
    assert.ok(saved, `找不到資料匯入作業 ${current.id}`);
    assert.equal(saved.choices?.budgetMonth, budgetMonth, "data_imports.choices 未保存預算套用月份");
    world.lastResponse = response;
  },
);

// T260 `"{使用者}" 已確認 "{分期}" 已處理 {已處理期數} 期、從 {分期起月}開始，"{固定支出}" 從 {固定起月}開始`
// 只送分期與固定支出的進度選擇，並確認資料匯入作業仍在預覽且 choices 已保存。
Given(
  "{string} 已確認 {string} 已處理 {int} 期、從 {month}開始，{string} 從 {month}開始",
  async function (
    this: LedgerWorld,
    userName: string,
    installmentName: string,
    processedPeriods: number,
    installmentStartMonth: string,
    fixedPlanName: string,
    fixedStartMonth: string,
  ) {
    const world = this as LedgerWorld & {
      dataImports?: { current?: { id: string; kind: string; status: string } };
    };
    const user = await world.user(userName);
    const current = world.dataImports?.current;
    assert.ok(current?.id, "尚未建立目前的資料匯入作業（world.dataImports.current）");

    const [importRow] = await query<{ kind: string; status: string; version: number }>(
      `SELECT kind, status, version FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, current.id],
    );
    assert.ok(importRow, `找不到資料匯入作業 ${current.id}`);
    assert.equal(importRow.status, "previewing", "只有預覽中的作業可以確認計畫進度");

    const choices = {
      plans: [
        {
          legacyKey: installmentName,
          include: true,
          startMonth: installmentStartMonth,
          processedPeriods,
        },
        {
          legacyKey: fixedPlanName,
          include: true,
          startMonth: fixedStartMonth,
        },
      ],
    };
    const response = await apiRequest("PUT", `/data-imports/${current.id}/choices`, {
      cookie: user.cookie,
      ifMatch: importRow.version,
      body: choices,
    });
    assert.equal(response.status, 200, `保存固定與分期進度失敗：${JSON.stringify(response.body)}`);

    const [saved] = await query<{ kind: string; status: string; choices: unknown }>(
      `SELECT kind, status, choices FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, current.id],
    );
    assert.ok(saved, `找不到資料匯入作業 ${current.id}`);
    assert.equal(saved.status, "previewing");
    assert.deepEqual(saved.choices, choices, "data_imports.choices 未保存固定與分期進度");
    world.lastResponse = response;
  },
);

// T269 `"{使用者}" 選擇共用預算套用到 {月份}，"{分期}" 已處理 {已處理期數} 期、從 {分期起月}開始，"{固定支出}" 從 {固定起月}開始`
// 一次提交預算月份與固定／分期進度選擇，回寫 API 回應供後續斷言使用。
When(
  "{string} 選擇共用預算套用到 {month}，{string} 已處理 {int} 期、從 {month}開始，{string} 從 {month}開始",
  async function (
    this: LedgerWorld,
    userName: string,
    budgetMonthText: string,
    installmentName: string,
    processedPeriods: number,
    installmentStartMonth: string,
    fixedPlanName: string,
    fixedStartMonth: string,
  ) {
    const world = this as LedgerWorld & {
      dataImports?: { current?: { id: string; kind: string; status: string } };
    };
    const user = await world.user(userName);
    const current = world.dataImports?.current;
    assert.ok(current?.id, "尚未建立目前的資料匯入作業（world.dataImports.current）");

    const [importRow] = await query<{ version: number }>(
      `SELECT version FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
      [user.ledgerId, current.id],
    );
    assert.ok(importRow, `找不到資料匯入作業 ${current.id}`);

    const body = {
      budgetMonth: parseMonth(budgetMonthText),
      plans: [
        {
          legacyKey: installmentName,
          include: true,
          startMonth: installmentStartMonth,
          processedPeriods,
        },
        {
          legacyKey: fixedPlanName,
          include: true,
          startMonth: fixedStartMonth,
        },
      ],
    };
    world.lastResponse = await apiRequest("PUT", `/data-imports/${current.id}/choices`, {
      cookie: user.cookie,
      ifMatch: importRow.version,
      body,
    });
  },
);

// T278 `匯入預覽的已選擇事項如下：`
// 依 API 再讀與 data_imports 權威列核對預覽中已保存的預算月份及計畫進度。
Then("匯入預覽的已選擇事項如下：", async function (this: LedgerWorld, table: DataTable) {
  const world = this as LedgerWorld & { dataImports?: { current?: { id: string } } };
  const user = await world.user();
  const importId = world.dataImports?.current?.id ?? world.memo.dataImportId;
  assert.ok(typeof importId === "string", "沒有可查詢已選擇事項的資料匯入作業");

  const expected: { budgetMonth?: string; plans: Array<Record<string, unknown>> } = { plans: [] };
  for (const { 事項, 選擇 } of table.hashes()) {
    assert.ok(事項 && 選擇, "選擇表格的事項與選擇欄位不可為空");
    if (事項 === "預算套用月份") {
      expected.budgetMonth = parseMonth(選擇);
      continue;
    }

    const processedPeriods = 選擇.match(/^已處理\s+(\d+)\s+期[，,]\s*(\d{4}) 年 (\d{1,2}) 月起$/);
    if (processedPeriods) {
      expected.plans.push({
        legacyKey: 事項,
        include: true,
        startMonth: `${processedPeriods[2]}-${processedPeriods[3]!.padStart(2, "0")}`,
        processedPeriods: Number(processedPeriods[1]),
      });
      continue;
    }

    const startMonth = 選擇.match(/^(\d{4}) 年 (\d{1,2}) 月起$/);
    assert.ok(startMonth, `無法辨識「${事項}」的計畫選擇「${選擇}」`);
    expected.plans.push({
      legacyKey: 事項,
      include: true,
      startMonth: `${startMonth[1]}-${startMonth[2]!.padStart(2, "0")}`,
    });
  }

  const response = await apiRequest("GET", `/data-imports/${importId}`, { cookie: user.cookie });
  assert.equal(response.status, 200, `重新讀取資料匯入選擇失敗：${JSON.stringify(response.body)}`);
  assert.deepEqual(response.body?.choices, expected, "GET /data-imports 回傳的選擇與表格不符");

  const [stored] = await query<{ status: string; choices: unknown }>(
    `SELECT status, choices FROM data_imports WHERE ledger_id = $1 AND import_id = $2`,
    [user.ledgerId, importId],
  );
  assert.ok(stored, `找不到資料匯入作業 ${importId}`);
  assert.equal(stored.status, "previewing", "選擇期間資料匯入作業應維持預覽狀態");
  assert.deepEqual(stored.choices, expected, "data_imports.choices 權威狀態與表格不符");
});

// T283 `只有 {月份}有預算，餐飲 {金額}`
// 核對 monthly_budgets/category_budgets 只落入指定月份與分類，並由 API 重讀該月及相鄰月份。
Then("只有 {month}有預算，餐飲 {amount}", async function (this: LedgerWorld, monthText: string, expectedAmount: number) {
  const user = await this.user();
  const month = parseMonth(monthText);
  const [yearText, monthNumberText] = month.split("-");
  const monthDate = new Date(Date.UTC(Number(yearText), Number(monthNumberText) - 1, 1));
  const adjacentMonths = [-1, 1].map((offset) => {
    const date = new Date(monthDate);
    date.setUTCMonth(date.getUTCMonth() + offset);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });

  const storedBudgets = await query<{ budget_id: string; month: string }>(
    `SELECT budget_id, to_char(month, 'YYYY-MM-DD') AS month
       FROM monthly_budgets
      WHERE ledger_id = $1
      ORDER BY month`,
    [user.ledgerId],
  );
  assert.deepEqual(
    storedBudgets.map((row) => row.month.slice(0, 7)),
    [month],
    `只有 ${month} 應有月預算`,
  );

  const storedCategories = await query<{ name: string; amount: number }>(
    `SELECT c.name, cb.amount
       FROM category_budgets cb
       JOIN categories c ON c.ledger_id = cb.ledger_id AND c.category_id = cb.category_id
      WHERE cb.ledger_id = $1 AND cb.budget_id = $2
      ORDER BY c.name`,
    [user.ledgerId, storedBudgets[0]!.budget_id],
  );
  assert.deepEqual(storedCategories, [{ name: "餐飲", amount: expectedAmount }], "該月只能有指定的餐飲分類預算");

  const targetResponse = await apiRequest("GET", `/budgets/${month}`, { cookie: user.cookie });
  assert.equal(targetResponse.status, 200, `讀取 ${month} 預算失敗（${targetResponse.status}）：${JSON.stringify(targetResponse.body)}`);
  assert.equal(targetResponse.body?.month, month, "預算 API 回傳月份不符");
  const targetCategories = (targetResponse.body?.categories ?? []) as Array<{
    category?: { name?: string };
    budgetAmount?: number | null;
  }>;
  assert.deepEqual(
    targetCategories
      .filter((row) => row.budgetAmount !== null && row.budgetAmount !== undefined)
      .map((row) => ({ name: row.category?.name ?? "", amount: row.budgetAmount }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [{ name: "餐飲", amount: expectedAmount }],
    `${month} API 分類預算不符`,
  );

  for (const adjacentMonth of adjacentMonths) {
    const response = await apiRequest("GET", `/budgets/${adjacentMonth}`, { cookie: user.cookie });
    assert.equal(response.status, 200, `讀取 ${adjacentMonth} 預算失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body?.month, adjacentMonth, `預算 API 回傳月份應為 ${adjacentMonth}`);
    assert.equal(response.body?.total?.budgetAmount ?? null, null, `${adjacentMonth} 不應有總額預算`);
    const categories = (response.body?.categories ?? []) as Array<{ budgetAmount?: number | null }>;
    assert.equal(
      categories.some((row) => row.budgetAmount !== null && row.budgetAmount !== undefined),
      false,
      `${adjacentMonth} 不應有分類預算`,
    );
  }
});

// 2026-11-06 資料匯入改版補上的句型。
const currentImportId = (world: LedgerWorld) => {
  const importId = (world as LedgerWorld & { dataImports?: { current?: { id: string } } }).dataImports?.current?.id;
  assert.equal(typeof importId, "string", "沒有目前的匯入作業");
  return importId as string;
};
Given("{string} 把預算套用到 {month}，手機與影音訂閱都不匯入", async function (this: LedgerWorld, userName: string, month: string) {
  const user = await this.user(userName);
  const importId = currentImportId(this);
  const [row] = await query<{ version: number }>("SELECT version FROM data_imports WHERE ledger_id = $1 AND import_id = $2", [user.ledgerId, importId]);
  const saved = await apiRequest("PUT", `/data-imports/${importId}/choices`, { cookie: user.cookie, ifMatch: row?.version, body: { budgetMonth: month, plans: [{ legacyKey: "手機", include: false }, { legacyKey: "影音訂閱", include: false }] } });
  assert.equal(saved.status, 200, `儲存選擇失敗：${JSON.stringify(saved.body)}`);
});
Then("這次匯入已完成，帳上沒有計畫", async function (this: LedgerWorld) {
  assert.equal(this.lastResponse?.status, 200, `確認匯入應成功：${JSON.stringify(this.lastResponse?.body)}`);
  assert.equal(this.lastResponse?.body.status, "completed", "匯入作業應已完成");
  const user = await this.user();
  const [plans] = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM plans WHERE ledger_id = $1", [user.ledgerId]);
  assert.equal(plans?.count, 0, "不應建立任何計畫");
});
async function confirmImportWithEvent(world: LedgerWorld, userName: string, eventKey: string) {
  const user = await world.user(userName);
  return apiRequest("POST", `/data-imports/${currentImportId(world)}/confirm`, { cookie: user.cookie, idempotencyKey: eventKey });
}
Given("{string} 已以來源事件 {string} 確認這次資料匯入", async function (this: LedgerWorld, userName: string, eventKey: string) {
  const response = await confirmImportWithEvent(this, userName, eventKey);
  assert.equal(response.status, 200, `來源事件「${eventKey}」首次應成功：${JSON.stringify(response.body)}`);
  this.sourceEventResponses[eventKey] = { status: response.status, body: response.body };
});
When("{string} 以來源事件 {string} 確認這次資料匯入", async function (this: LedgerWorld, userName: string, eventKey: string) {
  this.lastResponse = await confirmImportWithEvent(this, userName, eventKey);
});

// ───────────── 商家（資料匯入與備份/dsl.md「商家」） ─────────────

// `"{使用者}" 已匯出完整備份，之後刪除了 "{項目}"`
Given("{string} 已匯出完整備份，之後刪除了 {string}", async function (this: LedgerWorld, userName: string, title: string) {
  const user = await this.user(userName);
  const exported = await apiRequest("GET", "/backup", { cookie: user.cookie });
  assert.equal(exported.status, 200, `匯出完整備份失敗：${JSON.stringify(exported.body)}`);
  this.backupFiles.full = JSON.stringify(exported.body);

  const [target] = await query<{ transaction_id: string; version: number }>(
    "SELECT transaction_id, version FROM transactions WHERE ledger_id = $1 AND title = $2",
    [user.ledgerId, title],
  );
  assert.ok(target, `帳上沒有「${title}」`);
  const deleted = await apiRequest("DELETE", `/transactions/${target.transaction_id}`, { cookie: user.cookie, ifMatch: target.version });
  assert.equal(deleted.status, 204, `刪除「${title}」失敗：${JSON.stringify(deleted.body)}`);
  const [remaining] = await query<{ count: number }>("SELECT count(*)::int AS count FROM transactions WHERE ledger_id = $1 AND title = $2", [user.ledgerId, title]);
  assert.equal(remaining.count, 0, `「${title}」應已刪除`);
});

// `"{使用者}" 以剛才匯出的完整備份還原`
When("{string} 以剛才匯出的完整備份還原", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  assert.ok(this.backupFiles.full, "還沒有剛才匯出的完整備份");
  const form = new FormData();
  form.set("kind", "full_backup");
  form.set("file", new Blob([this.backupFiles.full], { type: "application/json" }), "personal-ledger-backup.json");
  const uploaded = await apiRequest("POST", "/data-imports", { cookie: user.cookie, rawBody: form });
  assert.equal(uploaded.status, 201, `上傳完整備份失敗：${JSON.stringify(uploaded.body)}`);
  const importId = (uploaded.body as { importId?: string }).importId;
  assert.ok(importId, "完整備份預覽回應缺少作業識別");
  const [importRow] = await query<{ version: number }>("SELECT version FROM data_imports WHERE ledger_id = $1 AND import_id = $2", [user.ledgerId, importId]);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("POST", `/data-imports/${importId}/confirm`, { cookie: user.cookie, ifMatch: importRow.version });
  assert.equal(this.lastResponse.status, 200, `確認還原失敗：${JSON.stringify(this.lastResponse.body)}`);
});
