// 權威 DSL：specs/truth/features/backend/帳單對帳/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { buildCsv } from "../../shared/files/csv";
import { writeTempFile } from "../../shared/files/temp";
import { query } from "../../shared/db";
import { changedTables, takeSnapshot } from "../support/snapshot";
import { ensureCategory, ensurePaymentSource } from "../../shared/reference-data";
import type { LedgerWorld } from "../support/world";

// T199：依 DataTable 表頭與列值建立 UTF-8 合成 CSV，只準備檔案，不呼叫 API。
Given(
  /^"([^"]+)" 的 (\d{4} 年 \d{1,2} 月)帳單 CSV 內容如下：$/,
  function (this: LedgerWorld, paymentSource: string, month: string, table: DataTable) {
    assert.match(month, /^(?:\d{4} 年 \d{1,2} 月|\d{4}-\d{2})$/, `帳單月份格式不正確：${month}`);
    const [header, ...rows] = table.raw();
    assert.ok(header?.length, "帳單 CSV DataTable 必須提供欄名表頭");
    assert.ok(rows.length, "帳單 CSV DataTable 必須至少提供一列資料");
    assert.ok(header.every((column) => column.length > 0), "帳單 CSV 欄名不可為空");
    assert.ok(rows.every((row) => row.length === header.length), "帳單 CSV 每列欄數必須與表頭一致");

    const csv = buildCsv(header, rows);
    const filePath = writeTempFile(`statement-${paymentSource.replace(/[^\p{L}\p{N}-]/gu, "_")}.csv`, csv);
    this.csvFiles[paymentSource] = filePath;
  },
);

// T219：比對帳單預覽摘要表格與 API 回應、資料庫批次摘要。
Then(
  "帳單預覽如下：",
  async function (this: LedgerWorld, table: DataTable) {
    const user = await this.user();
    const batch = this.batches.current;
    assert.ok(batch?.id, "尚未準備目前帳單批次");
    const response = this.lastResponse;
    assert.ok(response, "尚無帳單預覽 API 回應");
    const expected = new Map(table.hashes().map((row) => [row["項目"], row["值"]]));
    const required = ["欄位", "筆數", "日期範圍", "付款來源", "狀態"];
    for (const item of required) assert.ok(expected.has(item), `帳單預覽表格缺少「${item}」`);

    const body = response.body as {
      detectedColumns?: string[];
      rowCount?: number;
      dateFrom?: string | null;
      dateTo?: string | null;
      paymentSource?: { name?: string } | string;
      status?: string;
    };
    const columns = expected.get("欄位")!.split("、").map((column) => column.trim());
    const count = Number(expected.get("筆數"));
    assert.ok(Number.isInteger(count), "帳單預覽筆數必須是整數");
    const range = expected.get("日期範圍")!.match(/^(\d{4}-\d{2}-\d{2}) 至 (\d{4}-\d{2}-\d{2})$/);
    const dateFrom = range?.[1] ?? null;
    const dateTo = range?.[2] ?? null;
    const status = expected.get("狀態") === "預覽中" ? "previewing" : expected.get("狀態");
    const paymentSourceName = typeof body.paymentSource === "string" ? body.paymentSource : body.paymentSource?.name;
    assert.deepEqual(body.detectedColumns, columns, "API 預覽欄位不符");
    assert.equal(body.rowCount, count, "API 預覽筆數不符");
    assert.equal(body.dateFrom ?? null, dateFrom, "API 預覽起始日期不符");
    assert.equal(body.dateTo ?? null, dateTo, "API 預覽結束日期不符");
    assert.equal(paymentSourceName, expected.get("付款來源"), "API 預覽付款來源不符");
    assert.equal(body.status, status, "API 預覽狀態不符");

    const [stored] = await query<{ detected_columns: string[]; row_count: number; date_from: string | null; date_to: string | null; payment_source: string; status: string }>(
      `SELECT si.detected_columns, si.row_count,
              to_char(si.date_from, 'YYYY-MM-DD') AS date_from,
              to_char(si.date_to, 'YYYY-MM-DD') AS date_to,
              ps.name AS payment_source, si.status::text AS status
         FROM statement_imports si
         JOIN payment_sources ps ON ps.payment_source_id = si.payment_source_id AND ps.ledger_id = si.ledger_id
        WHERE si.batch_id = $1 AND si.ledger_id = $2`,
      [batch.id, user.ledgerId],
    );
    assert.ok(stored, "資料庫找不到目前帳單批次");
    assert.deepEqual(stored.detected_columns, columns, "資料庫預覽欄位不符");
    assert.equal(stored.row_count, count, "資料庫預覽筆數不符");
    assert.equal(stored.date_from, dateFrom, "資料庫預覽起始日期不符");
    assert.equal(stored.date_to, dateTo, "資料庫預覽結束日期不符");
    assert.equal(stored.payment_source, expected.get("付款來源"), "資料庫預覽付款來源不符");
    assert.equal(stored.status, "previewing", "資料庫帳單批次狀態應為 preview");
  },
);

// T220：檢查預覽指定 1-based 列的呈現內容、重新讀取結果與權威列資料。
Then(
  /^帳單預覽的第 (\d+) 列摘要為 "([^"]+)"、金額為 (\d+)$/,
  async function (this: LedgerWorld, rowNumberText: string, description: string, amountText: string) {
    const rowNumber = Number(rowNumberText);
    const amount = Number(amountText);
    assert.ok(Number.isSafeInteger(rowNumber) && rowNumber >= 1, "帳單預覽列號必須是正整數");
    assert.ok(Number.isSafeInteger(amount), "帳單預覽金額必須是整數");
    const batch = this.batches.current;
    assert.ok(batch?.id, "尚未準備目前帳單批次");
    const user = await this.user();

    const assertRequestedRow = (rows: unknown, source: string) => {
      assert.ok(Array.isArray(rows), `${source} 未回傳帳單列`);
      const row = rows[rowNumber - 1] as { description?: unknown; amount?: unknown } | undefined;
      assert.ok(row, `${source} 缺少第 ${rowNumber} 列`);
      assert.equal(row.description, description, `${source} 第 ${rowNumber} 列摘要不符`);
      assert.equal(Number(row.amount), amount, `${source} 第 ${rowNumber} 列金額不符`);
    };

    assert.ok(this.lastResponse, "尚無帳單預覽回應");
    assertRequestedRow(this.lastResponse.body.rows, "帳單預覽回應");

    const reread = await apiRequest("GET", `/statement-imports/${batch.id}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, `重新讀取帳單預覽失敗（${reread.status}）`);
    assertRequestedRow(reread.body.rows, "重新讀取帳單預覽");

    const [stored] = await query<{ row_number: number; description: string; amount: number | null }>(
      `SELECT row_number, description, amount FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 AND row_number = $3`,
      [batch.id, user.ledgerId, rowNumber],
    );
    assert.ok(stored, `資料庫找不到第 ${rowNumber} 列帳單資料`);
    assert.equal(stored.row_number, rowNumber, "資料庫帳單列號不符");
    assert.equal(stored.description, description, "資料庫帳單列摘要不符");
    assert.equal(stored.amount, amount, "資料庫帳單列金額不符");
  },
);

// T221：檢查再次上傳預覽中的每一列皆為重複，並帶有前次處理結果。
Then(
  /^帳單預覽的每一列都標示為先前已處理過$/,
  async function (this: LedgerWorld) {
    const batch = this.batches.reupload;
    assert.ok(batch?.id, "尚未準備再次上傳的帳單批次");
    const user = await this.user();
    assert.ok(this.lastResponse, "尚無再次上傳帳單預覽回應");

    const assertDuplicateRows = (value: unknown, source: string) => {
      assert.ok(Array.isArray(value), `${source} 未回傳帳單列`);
      assert.ok(value.length > 0, `${source} 必須至少有一列`);
      for (const [index, row] of value.entries()) {
        assert.ok(row && typeof row === "object", `${source} 第 ${index + 1} 列格式錯誤`);
        const result = row as { status?: unknown; previousResult?: unknown };
        assert.equal(result.status, "duplicate", `${source} 第 ${index + 1} 列應標示為 duplicate`);
        assert.ok(result.previousResult != null, `${source} 第 ${index + 1} 列缺少前次處理結果`);
      }
    };
    assertDuplicateRows(this.lastResponse.body.rows, "帳單預覽回應");

    const rows = await query<{
      row_number: number;
      status: string;
      duplicate_of_row_id: string | null;
    }>(
      `SELECT row_number, status::text AS status, duplicate_of_row_id
         FROM statement_import_rows WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batch.id, user.ledgerId],
    );
    assert.ok(rows.length > 0, "資料庫找不到再次上傳帳單列");
    for (const row of rows) {
      assert.equal(row.status, "duplicate", `資料庫第 ${row.row_number} 列應標示為 duplicate`);
      assert.ok(row.duplicate_of_row_id, `資料庫第 ${row.row_number} 列缺少前次列連結`);
    }
  },
);

// T222：逐列比對確認後 API 判定與 statement_import_rows 權威狀態。
Then(
  "各列判定如下：",
  async function (this: LedgerWorld, table: DataTable) {
    const user = await this.user();
    const batch = this.batches.current;
    assert.ok(batch?.id, "尚未準備目前帳單批次");
    const expectedRows = table.hashes().map((row, index) => {
      const date = row["交易日"]?.trim();
      const description = row["商店"]?.trim();
      const amountText = row["金額"]?.trim();
      const decision = row["判定"]?.trim();
      const detail = row["原因或候選"]?.trim() ?? "";
      assert.ok(date && description && amountText && decision, `第 ${index + 1} 列缺少必填判定欄位`);
      const dateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
      assert.ok(dateParts, `第 ${index + 1} 列交易日格式錯誤：${date}`);
      const year = Number(dateParts[1]);
      const month = Number(dateParts[2]);
      const day = Number(dateParts[3]);
      const parsedDate = new Date(Date.UTC(year, month - 1, day));
      const validDate = parsedDate.getUTCFullYear() === year && parsedDate.getUTCMonth() === month - 1 && parsedDate.getUTCDate() === day;
      const numericAmount = Number(amountText.replaceAll(",", ""));
      assert.ok(Number.isFinite(numericAmount), `第 ${index + 1} 列金額格式錯誤：${amountText}`);
      const statusByLabel: Record<string, string> = {
        "待處理": "pending",
        "疑似相符": "suspected_match",
        "退款待處理": "refund_pending",
        "無法處理": "unprocessable",
      };
      const status = statusByLabel[decision];
      assert.ok(status, `第 ${index + 1} 列判定不支援：${decision}`);
      assert.equal(status === "unprocessable" && detail.length > 0 || status !== "unprocessable", true,
        `第 ${index + 1} 列無法處理時必須提供原因`);
      return {
        date: validDate ? date : null,
        description,
        amount: Number.isSafeInteger(numericAmount) ? numericAmount : null,
        status,
        reason: status === "unprocessable" ? detail : null,
        candidate: status === "suspected_match" ? detail : "",
      };
    });
    assert.ok(expectedRows.length > 0, "各列判定 DataTable 必須至少有一列");

    const reread = await apiRequest("GET", `/statement-imports/${batch.id}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, `重新讀取已確認帳單失敗（${reread.status}）`);
    const apiRows = reread.body.rows as Array<{
      rowId: string; rowNumber: number; transactionDate: string | null; amount: number | null;
      description: string; status: string; reason: string | null;
      candidates: Array<{ title?: string; paymentTotal?: number | null }>;
    }>;
    assert.ok(Array.isArray(apiRows), "重新讀取帳單未回傳列判定");
    assert.equal(apiRows.length, expectedRows.length, "API 帳單列數與判定 DataTable 不同");
    for (const [index, expected] of expectedRows.entries()) {
      const actual = apiRows[index];
      assert.ok(actual, `API 缺少第 ${index + 1} 列判定`);
      assert.equal(actual.rowNumber, index + 1, `API 第 ${index + 1} 列序號不符`);
      assert.equal(actual.transactionDate, expected.date, `API 第 ${index + 1} 列日期不符`);
      assert.equal(actual.description, expected.description, `API 第 ${index + 1} 列商店不符`);
      assert.equal(actual.amount, expected.amount, `API 第 ${index + 1} 列金額不符`);
      assert.equal(actual.status, expected.status, `API 第 ${index + 1} 列判定不符`);
      assert.equal(actual.reason ?? null, expected.reason, `API 第 ${index + 1} 列原因不符`);
      const candidates = Array.isArray(actual.candidates) ? actual.candidates : [];
      if (expected.candidate) {
        const match = /^(.*?)（付款合計\s*([\d,]+)）$/.exec(expected.candidate);
        assert.ok(match, `第 ${index + 1} 列候選格式應為「名稱（付款合計 金額）」`);
        assert.equal(candidates.length, 1, `API 第 ${index + 1} 列候選數不符`);
        assert.equal(candidates[0]?.title, match[1], `API 第 ${index + 1} 列候選名稱不符`);
        assert.equal(Number(candidates[0]?.paymentTotal), Number(match[2]?.replaceAll(",", "")), `API 第 ${index + 1} 列候選付款合計不符`);
      } else {
        assert.equal(candidates.length, 0, `API 第 ${index + 1} 列不應有候選交易`);
      }
    }

    const storedRows = await query<{
      row_id: string; row_number: number; transaction_date: string | null; amount: number | null;
      description: string; status: string; reason: string | null;
    }>(
      `SELECT row_id, row_number, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
              amount, description, status::text AS status, reason
         FROM statement_import_rows WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batch.id, user.ledgerId],
    );
    assert.equal(storedRows.length, expectedRows.length, "權威資料庫帳單列數與判定 DataTable 不同");
    for (const [index, expected] of expectedRows.entries()) {
      const stored = storedRows[index];
      const actual = apiRows[index];
      assert.ok(stored && actual, `權威資料缺少第 ${index + 1} 列`);
      assert.equal(stored.row_id, actual.rowId, `第 ${index + 1} 列 API 與資料庫識別不同`);
      assert.equal(stored.row_number, index + 1);
      assert.equal(stored.transaction_date, expected.date, `資料庫第 ${index + 1} 列日期不符`);
      assert.equal(stored.description, expected.description, `資料庫第 ${index + 1} 列商店不符`);
      assert.equal(stored.amount, expected.amount === null ? null : Math.abs(expected.amount), `資料庫第 ${index + 1} 列金額不符`);
      assert.equal(stored.status, expected.status, `資料庫第 ${index + 1} 列判定不符`);
      assert.equal(stored.reason, expected.reason, `資料庫第 ${index + 1} 列原因不符`);
    }
  },
);

// T216：忽略目前帳單批次中的未處理列，確認列未連結交易且帳務收支不變。
When(
  '{string} 忽略 {string} 這一列',
  async function (this: LedgerWorld, userName: string, description: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row?.id && row.batchId, `world.importRows 找不到帳單列「${description}」，請先確認匯入帳單`);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const [beforeRow] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM statement_import_rows
        WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(beforeRow, `資料庫找不到帳單列「${description}」`);

    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/ignore`, {
      cookie: user.cookie,
    });
    this.lastResponse = response;

    const [stored] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM statement_import_rows
        WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到帳單列「${description}」`);
    const after = await takeSnapshot(user.ledgerId);
    if (response.status === 200) {
      assert.ok(["pending", "suspected_match", "refund_pending"].includes(beforeRow.status), `只有尚未處理的帳單列「${description}」可成功忽略`);
      assert.equal(beforeRow.transaction_id, null, `帳單列「${description}」忽略前不得已連結交易`);
      assert.equal(response.body.row?.status, "ignored", `API 帳單列「${description}」應為 ignored`);
      assert.equal(response.body.row?.transactionId ?? null, null, "忽略帳單列不得關聯交易");
      assert.equal(response.body.transaction ?? null, null, "忽略帳單列不得建立交易");
      assert.equal(stored.status, "ignored", `資料庫帳單列「${description}」應為 ignored`);
      assert.equal(stored.transaction_id, null, "忽略帳單列不得關聯交易");
      assert.deepEqual(
        changedTables(before, after).filter((table) =>
          ["transactions", "refunds", "refund_allocations", "debts", "settlements"].includes(table),
        ),
        [],
        "忽略帳單列不得改變帳本收支或債務結清",
      );
      this.importRows[description] = { ...row, status: "ignored" };
    } else {
      assert.equal(response.status, 409, `忽略已處理帳單列應回傳 409（${response.status}）：${JSON.stringify(response.body)}`);
      assert.deepEqual(stored, beforeRow, "忽略失敗時帳單列必須維持不變");
      assert.deepEqual(after, before, "忽略失敗時帳本必須維持不變");
    }
  },
);

// T208：以已準備的合成 CSV 上傳帳單，保存 preview 批次且不新增交易。
When(
  '{string} 選擇付款來源 {string} 並上傳這份帳單',
  async function (this: LedgerWorld, userName: string, sourceName: string) {
    const user = await this.user(userName);
    const filePath = this.csvFiles[sourceName];
    assert.ok(filePath, `找不到「${sourceName}」的合成帳單 CSV`);
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    form.set("file", new Blob([await readFile(filePath)], { type: "text/csv" }), `${sourceName}-帳單.csv`);

    const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    if (uploaded.status !== 201) {
      this.lastResponse = uploaded;
      assert.deepEqual(await takeSnapshot(user.ledgerId), before, `上傳「${sourceName}」帳單遭拒後帳本不得改變`);
      return;
    }
    const batchId: string | undefined = uploaded.body.batchId;
    assert.ok(batchId, "上傳帳單回應缺少批次識別");

    const preview = await apiRequest("GET", `/statement-imports/${batchId}`, { cookie: user.cookie });
    assert.equal(preview.status, 200, `讀取「${sourceName}」帳單預覽失敗`);
    assert.equal(preview.body.status, "previewing", "上傳帳單應建立 preview 批次");
    const [stored] = await query<{ status: string; payment_source_id: string; row_count: number }>(
      `SELECT status::text AS status, payment_source_id, row_count
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batchId, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到「${sourceName}」帳單批次`);
    assert.equal(stored.status, "previewing", "資料庫帳單批次應維持 preview");
    assert.equal(stored.payment_source_id, paymentSourceId, "帳單批次付款來源不符");
    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(changedTables(before, after).filter((table) => table === "transactions"), [], "上傳帳單不得新增交易");

    this.batches.current = { id: batchId, version: uploaded.body.version, paymentSource: sourceName };
    this.imports.current = this.batches.current;
    this.lastResponse = uploaded;
  },
);

// T211：確認目前帳單批次，保存回應與列識別，且不新增交易。
When(
  '{string} 確認匯入這批帳單',
  async function (this: LedgerWorld, userName: string) {
    const user = await this.user(userName);
    const batch = this.batches.current;
    assert.ok(batch?.id, "尚未準備目前帳單批次");
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const before = await takeSnapshot(user.ledgerId);

    const confirmed = await apiRequest("POST", `/statement-imports/${batch.id}/confirm`, { cookie: user.cookie });
    this.lastResponse = confirmed;
    if (confirmed.status !== 200) {
      const afterFailure = await takeSnapshot(user.ledgerId);
      assert.deepEqual(changedTables(before, afterFailure), [], "確認帳單失敗時批次與帳本必須維持不變");
      return;
    }
    assert.equal(confirmed.status, 200, `確認目前帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);

    const reread = await apiRequest("GET", `/statement-imports/${batch.id}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, "重新讀取目前帳單失敗");
    assert.equal(reread.body.status, "confirmed", "帳單批次應為 confirmed");
    const apiRows = reread.body.rows as Array<{ rowId: string; description: string; status: string }>;
    assert.ok(Array.isArray(apiRows), "確認後帳單應回傳列判定");

    const storedRows = await query<{ row_id: string; description: string; status: string }>(
      `SELECT row_id, description, status::text AS status FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batch.id, user.ledgerId],
    );
    assert.equal(storedRows.length, apiRows.length, "資料庫帳單列數應與 API 相同");
    for (const [index, apiRow] of apiRows.entries()) {
      const stored = storedRows[index];
      assert.ok(stored, `資料庫缺少第 ${index + 1} 列`);
      assert.equal(stored.row_id, apiRow.rowId);
      assert.equal(stored.description, apiRow.description);
      assert.equal(stored.status, apiRow.status);
      this.importRows[apiRow.description] = { id: apiRow.rowId, batchId: batch.id };
    }

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(changedTables(before, after).filter((table) => table === "transactions"), [], "確認帳單不得新增交易");
    this.batches.current = { ...batch, version: confirmed.body.version };
  },
);

// T207：以同一 CSV 與原欄位對應再次上傳，建立預覽批次並確認來源與指紋一致。
Given(
  "{string} 已選擇付款來源 {string} 並再次上傳同一份帳單",
  async function (this: LedgerWorld, userName: string, sourceName: string) {
    const user = await this.user(userName);
    const previous = this.imports.current;
    assert.ok(previous?.id, "尚未準備可重複上傳的帳單批次");
    assert.equal(previous.paymentSource, sourceName, "再次上傳的付款來源必須與前一批帳單相同");
    const filePath = this.csvFiles[sourceName];
    assert.ok(filePath, `找不到「${sourceName}」的合成帳單 CSV`);
    const [original] = await query<{
      payment_source_id: string;
      file_fingerprint: string;
      column_mapping: { date: string; amount: string; description: string };
      status: string;
    }>(
      `SELECT payment_source_id, file_fingerprint, column_mapping, status::text AS status
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [previous.id, user.ledgerId],
    );
    assert.ok(original, "資料庫找不到前一批帳單");
    assert.equal(original.status, "confirmed", "重複上傳前一批帳單必須已確認");

    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    assert.equal(original.payment_source_id, paymentSourceId, "前一批帳單付款來源不符");
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    form.set("file", new Blob([await readFile(filePath)], { type: "text/csv" }), `${sourceName}-再次上傳.csv`);
    const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    assert.equal(uploaded.status, 201, `再次上傳「${sourceName}」帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    const batchId: string = uploaded.body.batchId;
    assert.notEqual(batchId, previous.id, "再次上傳必須建立新的帳單批次");

    const mapped = await apiRequest("PUT", `/statement-imports/${batchId}/column-mapping`, {
      cookie: user.cookie,
      ifMatch: uploaded.body.version,
      body: original.column_mapping,
    });
    assert.equal(mapped.status, 200, `設定再次上傳帳單欄位失敗（${mapped.status}）：${JSON.stringify(mapped.body)}`);

    const [duplicate] = await query<{
      payment_source_id: string;
      file_fingerprint: string;
      column_mapping: { date: string; amount: string; description: string };
      status: string;
    }>(
      `SELECT payment_source_id, file_fingerprint, column_mapping, status::text AS status
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batchId, user.ledgerId],
    );
    assert.ok(duplicate, "資料庫找不到再次上傳的帳單批次");
    assert.equal(duplicate.status, "previewing", "再次上傳的帳單批次應維持 preview");
    assert.equal(duplicate.payment_source_id, original.payment_source_id, "再次上傳批次付款來源應與前次相同");
    assert.equal(duplicate.file_fingerprint, original.file_fingerprint, "再次上傳批次檔案指紋應與前次相同");
    assert.deepEqual(duplicate.column_mapping, original.column_mapping, "再次上傳批次應沿用前次摘要欄位對應");

    const batch = { id: batchId, version: mapped.body.version, paymentSource: sourceName };
    this.batches.reupload = batch;
    this.imports.reupload = batch;
    this.lastResponse = mapped;
  },
);

// T209：以同一 CSV 與原欄位對應再次上傳，建立新預覽批次並驗證付款來源與檔案指紋。
When(
  '{string} 選擇付款來源 {string} 並再次上傳同一份帳單',
  async function (this: LedgerWorld, userName: string, sourceName: string) {
    const user = await this.user(userName);
    const previous = this.batches.current ?? this.imports.current;
    assert.ok(previous?.id, "尚未準備可重複上傳的帳單批次");
    assert.equal(previous.paymentSource, sourceName, "再次上傳的付款來源必須與前一批帳單相同");

    const [original] = await query<{
      payment_source_id: string;
      file_fingerprint: string;
      raw_content: string;
      column_mapping: { date: string; amount: string; description: string };
      status: string;
    }>(
      `SELECT payment_source_id, file_fingerprint, raw_content, column_mapping, status::text AS status
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [previous.id, user.ledgerId],
    );
    assert.ok(original, "資料庫找不到前一批帳單");
    assert.equal(original.status, "confirmed", "重複上傳前一批帳單必須已確認");

    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    assert.equal(original.payment_source_id, paymentSourceId, "前一批帳單付款來源不符");
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    const filePath = writeTempFile(`statement-${sourceName.replace(/[^\p{L}\p{N}-]/gu, "_")}-reupload.csv`, original.raw_content);
    form.set("file", new Blob([await readFile(filePath)], { type: "text/csv" }), `${sourceName}-再次上傳.csv`);
    const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    assert.equal(uploaded.status, 201, `再次上傳「${sourceName}」帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    const batchId: string | undefined = uploaded.body.batchId;
    assert.ok(batchId, "再次上傳帳單回應缺少批次識別");
    assert.notEqual(batchId, previous.id, "再次上傳必須建立新的帳單批次");

    const mapped = await apiRequest("PUT", `/statement-imports/${batchId}/column-mapping`, {
      cookie: user.cookie,
      ifMatch: uploaded.body.version,
      body: original.column_mapping,
    });
    assert.equal(mapped.status, 200, `設定再次上傳帳單欄位失敗（${mapped.status}）：${JSON.stringify(mapped.body)}`);
    const preview = await apiRequest("GET", `/statement-imports/${batchId}`, { cookie: user.cookie });
    assert.equal(preview.status, 200, "讀取再次上傳帳單預覽失敗");
    assert.equal(preview.body.status, "previewing", "再次上傳帳單應建立 preview 批次");

    const [duplicate] = await query<{
      payment_source_id: string;
      file_fingerprint: string;
      column_mapping: { date: string; amount: string; description: string };
      status: string;
    }>(
      `SELECT payment_source_id, file_fingerprint, column_mapping, status::text AS status
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batchId, user.ledgerId],
    );
    assert.ok(duplicate, "資料庫找不到再次上傳的帳單批次");
    assert.equal(duplicate.status, "previewing", "再次上傳的帳單批次應維持 preview");
    assert.equal(duplicate.payment_source_id, original.payment_source_id, "再次上傳批次付款來源應與前次相同");
    assert.equal(duplicate.file_fingerprint, original.file_fingerprint, "再次上傳批次檔案指紋應與前次相同");
    assert.deepEqual(duplicate.column_mapping, original.column_mapping, "再次上傳批次應沿用前次摘要欄位對應");

    const batch = { id: batchId, version: mapped.body.version, paymentSource: sourceName };
    this.batches.reupload = batch;
    this.imports.reupload = batch;
    this.lastResponse = mapped;
  },
);

// T212：確認再次上傳的帳單，重複列沿用前次結果且不新增交易。
When(
  '{string} 確認匯入再次上傳的帳單',
  async function (this: LedgerWorld, userName: string) {
    const user = await this.user(userName);
    const batch = this.batches.reupload;
    assert.ok(batch?.id, "尚未準備再次上傳的帳單批次");

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const priorRows = await query<{
      row_id: string;
      row_number: number;
      description: string;
      status: string;
      transaction_id: string | null;
      refund_id: string | null;
    }>(
      `SELECT row_id, row_number, description, status::text AS status, transaction_id, refund_id
         FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [this.batches.current?.id, user.ledgerId],
    );
    assert.ok(priorRows.length, "找不到前一批已處理的帳單列");
    const previousBatchId = this.batches.current?.id;
    assert.ok(previousBatchId, "找不到前一批已確認帳單");

    const confirmed = await apiRequest("POST", `/statement-imports/${batch.id}/confirm`, { cookie: user.cookie });
    this.lastResponse = confirmed;
    assert.equal(confirmed.status, 200, `確認再次上傳帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);

    const reread = await apiRequest("GET", `/statement-imports/${batch.id}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, "重新讀取再次上傳帳單失敗");
    assert.equal(reread.body.status, "confirmed", "再次上傳帳單應為 confirmed");
    const rows = reread.body.rows as Array<{
      rowId: string;
      description: string;
      status: string;
      previousResult?: { status: string } | null;
    }>;
    assert.ok(Array.isArray(rows), "確認後再次上傳帳單應回傳列判定");
    assert.equal(rows.length, priorRows.length, "再次上傳帳單列數應與前一批一致");
    for (const [index, row] of rows.entries()) {
      const prior = priorRows[index];
      assert.ok(prior, `找不到前一批第 ${index + 1} 列`);
      assert.equal(row.status, "duplicate", `再次上傳列「${row.description}」應標記 duplicate`);
      assert.ok(row.previousResult, `再次上傳列「${row.description}」應提供前次處理結果`);
      assert.equal(row.previousResult.status, prior.status, `再次上傳列「${row.description}」應沿用前次狀態`);
    }

    const afterRows = await query<{
      row_id: string;
      status: string;
      duplicate_of_row_id: string | null;
      transaction_id: string | null;
      refund_id: string | null;
    }>(
      `SELECT row_id, status::text AS status, duplicate_of_row_id, transaction_id, refund_id
         FROM statement_import_rows WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batch.id, user.ledgerId],
    );
    assert.equal(afterRows.length, priorRows.length, "資料庫再次上傳列數應與前一批相同");
    for (const [index, row] of afterRows.entries()) {
      const prior = priorRows[index];
      assert.ok(prior);
      assert.equal(row.status, "duplicate", "資料庫再次上傳列應為 duplicate");
      assert.equal(row.duplicate_of_row_id, prior.row_id, "重複列應連回前一批對應列");
      assert.equal(row.transaction_id, null, "重複列不得複製前次交易關聯");
      assert.equal(row.refund_id, null, "重複列不得複製前次退款關聯");
    }
    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(changedTables(before, after).filter((table) => table === "transactions"), [], "確認重複帳單不得新增交易");
    this.batches.reupload = { ...batch, version: confirmed.body.version };
  },
);

// T223：依 DataTable 驗證再次匯入的重複列沿用前次狀態與資料連結。
Then(
  "再次匯入的各列都標示為重複，並沿用前次結果：",
  async function (this: LedgerWorld, table: DataTable) {
    const user = await this.user();
    const originalBatch = this.batches.current;
    const reuploadBatch = this.batches.reupload;
    assert.ok(originalBatch?.id, "尚未準備前次帳單批次");
    assert.ok(reuploadBatch?.id, "尚未準備再次上傳的帳單批次");

    const statusByLabel: Record<string, string> = {
      "疑似相符": "suspected_match",
      "已忽略": "ignored",
      "已補記": "backfilled",
      "無法處理": "unprocessable",
      "退款待處理": "refund_pending",
    };
    const expected = table.hashes().map((row, index) => {
      const description = row["商店"]?.trim();
      const label = row["前次結果"]?.trim();
      assert.ok(description && label, `第 ${index + 1} 列缺少商店或前次結果`);
      const status = statusByLabel[label];
      assert.ok(status, `第 ${index + 1} 列前次結果不支援：${label}`);
      return { description, status };
    });
    assert.ok(expected.length > 0, "再次匯入結果 DataTable 必須至少有一列");
    assert.equal(new Set(expected.map((row) => row.description)).size, expected.length, "再次匯入結果 DataTable 不可有重複商店");

    const [priorRows, duplicateResponse] = await Promise.all([
      query<{
        row_id: string;
        description: string;
        status: string;
        transaction_id: string | null;
        refund_id: string | null;
      }>(
        `SELECT row_id, description, status::text AS status, transaction_id, refund_id
           FROM statement_import_rows WHERE batch_id = $1 AND ledger_id = $2`,
        [originalBatch.id, user.ledgerId],
      ),
      apiRequest("GET", `/statement-imports/${reuploadBatch.id}`, { cookie: user.cookie }),
    ]);
    assert.equal(duplicateResponse.status, 200, `重新讀取再次上傳帳單失敗（${duplicateResponse.status}）`);
    const apiRows = duplicateResponse.body.rows as Array<{
      description: string;
      status: string;
      previousResult?: { status?: string; transactionId?: string | null; refundId?: string | null } | null;
    }>;
    assert.ok(Array.isArray(apiRows), "再次上傳帳單未回傳列判定");
    assert.equal(apiRows.length, expected.length, "再次上傳 API 列數與 DataTable 不同");

    const duplicateRows = await query<{
      row_id: string;
      description: string;
      status: string;
      duplicate_of_row_id: string | null;
      transaction_id: string | null;
      refund_id: string | null;
    }>(
      `SELECT row_id, description, status::text AS status, duplicate_of_row_id, transaction_id, refund_id
         FROM statement_import_rows WHERE batch_id = $1 AND ledger_id = $2`,
      [reuploadBatch.id, user.ledgerId],
    );
    assert.equal(duplicateRows.length, expected.length, "資料庫再次上傳列數與 DataTable 不同");
    assert.equal(priorRows.length, expected.length, "前次帳單列數與 DataTable 不同");

    const priorByDescription = new Map(priorRows.map((row) => [row.description, row]));
    const apiByDescription = new Map(apiRows.map((row) => [row.description, row]));
    const duplicateByDescription = new Map(duplicateRows.map((row) => [row.description, row]));
    for (const item of expected) {
      const prior = priorByDescription.get(item.description);
      const apiRow = apiByDescription.get(item.description);
      const duplicate = duplicateByDescription.get(item.description);
      assert.ok(prior, `前次帳單缺少「${item.description}」`);
      assert.ok(apiRow, `再次上傳 API 缺少「${item.description}」`);
      assert.ok(duplicate, `資料庫再次上傳批次缺少「${item.description}」`);
      assert.equal(prior.status, item.status, `前次「${item.description}」狀態與 DataTable 不符`);
      assert.equal(apiRow.status, "duplicate", `再次上傳 API「${item.description}」應標示 duplicate`);
      assert.equal(apiRow.previousResult?.status, item.status, `API「${item.description}」未沿用 DataTable 指定的前次結果`);
      assert.equal(duplicate.status, "duplicate", `資料庫「${item.description}」應標示 duplicate`);
      assert.equal(duplicate.duplicate_of_row_id, prior.row_id, `資料庫「${item.description}」未連回前次列`);
      assert.equal(duplicate.transaction_id, null, `資料庫重複列「${item.description}」不得複製前次交易關聯`);
      assert.equal(duplicate.refund_id, null, `資料庫重複列「${item.description}」不得複製前次退款關聯`);
      assert.equal(prior.status, item.status, `前次「${item.description}」列狀態被改動`);
    }
  },
);

// T202：建立同一付款來源的另一個已確認批次，並保存第二批列識別。
Given(
  "{string} 已確認匯入 {string} 的另一份帳單：",
  async function (this: LedgerWorld, userName: string, sourceName: string, table: DataTable) {
    const user = await this.user(userName);
    const [header, ...rows] = table.raw();
    assert.ok(header?.length, "帳單 CSV DataTable 必須提供欄名表頭");
    assert.ok(rows.length, "帳單 CSV DataTable 必須至少提供一列資料");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    const csv = buildCsv(header, rows);
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    form.set("file", new Blob([csv], { type: "text/csv" }), `${sourceName}-另一份帳單.csv`);
    const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    assert.equal(uploaded.status, 201, `上傳「${sourceName}」另一份帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    const batchId: string = uploaded.body.batchId;
    assert.notEqual(batchId, this.imports.current?.id, "另一份帳單必須建立不同批次");

    const mapped = await apiRequest("PUT", `/statement-imports/${batchId}/column-mapping`, {
      cookie: user.cookie,
      ifMatch: uploaded.body.version,
      body: { date: "交易日", amount: "消費金額", description: "商店" },
    });
    assert.equal(mapped.status, 200, `設定「${sourceName}」另一份帳單欄位失敗（${mapped.status}）：${JSON.stringify(mapped.body)}`);
    const confirmed = await apiRequest("POST", `/statement-imports/${batchId}/confirm`, { cookie: user.cookie });
    assert.equal(confirmed.status, 200, `確認「${sourceName}」另一份帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);

    const reread = await apiRequest("GET", `/statement-imports/${batchId}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, `重新讀取「${sourceName}」另一份帳單失敗`);
    assert.equal(reread.body.status, "confirmed", "第二個帳單批次應為 confirmed");
    const apiRows = reread.body.rows as Array<{ rowId: string; description: string; status: string }>;
    assert.equal(apiRows.length, rows.length, "確認後第二批帳單列數應與 CSV 相同");
    const storedRows = await query<{ row_id: string; description: string; status: string }>(
      `SELECT row_id, description, status::text AS status FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batchId, user.ledgerId],
    );
    assert.equal(storedRows.length, apiRows.length, "資料庫第二批帳單列數應與 API 相同");
    for (const [index, apiRow] of apiRows.entries()) {
      const stored = storedRows[index];
      assert.ok(stored, `資料庫缺少第二批第 ${index + 1} 列`);
      assert.equal(stored.row_id, apiRow.rowId);
      assert.equal(stored.description, apiRow.description);
      assert.equal(stored.status, apiRow.status);
      this.importRows[apiRow.description] = { id: apiRow.rowId, batchId, paymentSource: sourceName };
    }
    this.imports.other = { id: batchId, version: confirmed.body.version, paymentSource: sourceName };
    this.lastResponse = confirmed;
  },
);

// T201：建立並確認帳單批次，將每列判定回寫 world，並以 GET 與資料庫確認狀態。
Given(
  "{string} 已確認匯入 {string} 的帳單：",
  async function (this: LedgerWorld, userName: string, sourceName: string, table: DataTable) {
    const user = await this.user(userName);
    const [header, ...rows] = table.raw();
    assert.ok(header?.length, "帳單 CSV DataTable 必須提供欄名表頭");
    assert.ok(rows.length, "帳單 CSV DataTable 必須至少提供一列資料");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    const csv = buildCsv(header, rows);
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    form.set("file", new Blob([csv], { type: "text/csv" }), `${sourceName}-帳單.csv`);
    const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    assert.equal(uploaded.status, 201, `上傳「${sourceName}」帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    const batchId: string = uploaded.body.batchId;
    const mapped = await apiRequest("PUT", `/statement-imports/${batchId}/column-mapping`, {
      cookie: user.cookie,
      ifMatch: uploaded.body.version,
      body: { date: "交易日", amount: "消費金額", description: "商店" },
    });
    assert.equal(mapped.status, 200, `設定「${sourceName}」帳單欄位失敗（${mapped.status}）：${JSON.stringify(mapped.body)}`);
    const confirmed = await apiRequest("POST", `/statement-imports/${batchId}/confirm`, { cookie: user.cookie });
    assert.equal(confirmed.status, 200, `確認「${sourceName}」帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);

    const reread = await apiRequest("GET", `/statement-imports/${batchId}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, `重新讀取「${sourceName}」帳單失敗`);
    assert.equal(reread.body.status, "confirmed", "帳單批次應為 confirmed");
    const apiRows = reread.body.rows as Array<{ rowId: string; description: string; status: string }>;
    assert.equal(apiRows.length, rows.length, "確認後帳單列數應與 CSV 相同");
    const storedRows = await query<{ row_id: string; description: string; status: string }>(
      `SELECT row_id, description, status::text AS status FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batchId, user.ledgerId],
    );
    assert.equal(storedRows.length, apiRows.length, "資料庫帳單列數應與 API 相同");
    for (const [index, apiRow] of apiRows.entries()) {
      const stored = storedRows[index];
      assert.ok(stored, `資料庫缺少第 ${index + 1} 列`);
      assert.equal(stored.row_id, apiRow.rowId);
      assert.equal(stored.description, apiRow.description);
      assert.equal(stored.status, apiRow.status);
      this.importRows[apiRow.description] = { id: apiRow.rowId, batchId, paymentSource: sourceName };
    }
    this.imports.current = { id: batchId, version: confirmed.body.version, paymentSource: sourceName };
    this.batches.current = this.imports.current;
    this.lastResponse = confirmed;
  },
);

// T200 上傳帳單並設定摘要欄位對應；只建立 preview 批次，不確認或新增交易。
Given(
  "{string} 已上傳 {string} 的帳單，摘要欄位對應為 {string}：",
  async function (this: LedgerWorld, userName: string, sourceName: string, descriptionColumn: string, table: DataTable) {
    const user = await this.user(userName);
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    const [header, ...rows] = table.raw();
    assert.ok(header?.length, "帳單 CSV DataTable 必須提供欄名表頭");
    assert.ok(rows.length, "帳單 CSV DataTable 必須至少提供一列資料");
    assert.ok(header.includes(descriptionColumn), `帳單 CSV 缺少摘要欄「${descriptionColumn}」`);

    const csv = buildCsv(header, rows);
    const filePath = writeTempFile(`statement-${sourceName.replace(/[^\p{L}\p{N}-]/gu, "_")}.csv`, csv);
    this.csvFiles[sourceName] = filePath;
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    form.set("file", new Blob([await readFile(filePath)], { type: "text/csv" }), `${sourceName}-帳單.csv`);
    const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    assert.equal(uploaded.status, 201, `上傳「${sourceName}」帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    const batchId: string = uploaded.body.batchId;

    const mapped = await apiRequest("PUT", `/statement-imports/${batchId}/column-mapping`, {
      cookie: user.cookie,
      ifMatch: uploaded.body.version,
      body: { date: "交易日", amount: "消費金額", description: descriptionColumn },
    });
    assert.equal(mapped.status, 200, `設定「${sourceName}」帳單摘要欄位失敗（${mapped.status}）：${JSON.stringify(mapped.body)}`);

    const [stored] = await query<{ status: string; row_count: number; column_mapping: { date: string; amount: string; description: string } }>(
      `SELECT status::text AS status, row_count, column_mapping
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batchId, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到「${sourceName}」帳單批次`);
    assert.equal(stored.status, "previewing", "帳單批次應維持預覽狀態");
    assert.equal(stored.row_count, rows.length, "帳單批次列數應與 CSV 相同");
    assert.deepEqual(stored.column_mapping, { date: "交易日", amount: "消費金額", description: descriptionColumn });
    this.imports.current = { id: batchId, version: mapped.body.version, paymentSource: sourceName };
    this.batches.current = this.imports.current;
    this.lastResponse = mapped;
  },
);

// T204：對已確認批次中的帳單列補記分類，確認該列與新建 csv 支出落入權威狀態。
Given(
  "{string} 已把 {string} 這一列補記為分類 {string}",
  async function (this: LedgerWorld, userName: string, description: string, categoryName: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row, `world.importRows 找不到帳單列「${description}」，請先確認匯入帳單`);
    const categoryId = await ensureCategory(user.ledgerId, categoryName);
    const before = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/backfill`, {
      cookie: user.cookie,
      body: { categoryId, title: description },
    });
    assert.equal(response.status, 201, `補記帳單列「${description}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const transactionId: string | undefined = response.body.transaction?.transactionId ?? response.body.row?.transactionId;
    assert.ok(transactionId, `補記帳單列「${description}」沒有回傳交易`);

    const [stored] = await query<{ status: string; transaction_id: string | null; channel: string | null; category_id: string | null; title: string; version: number }>(
      `SELECT r.status::text AS status, r.transaction_id, t.created_via::text AS channel, t.category_id, t.title, t.version
         FROM statement_import_rows r
         LEFT JOIN transactions t ON t.transaction_id = r.transaction_id AND t.ledger_id = r.ledger_id
        WHERE r.row_id = $1 AND r.ledger_id = $2`,
      [row.id, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到帳單列「${description}」`);
    assert.equal(stored.status, "backfilled", `帳單列「${description}」應為 backfilled`);
    assert.equal(stored.transaction_id, transactionId, `帳單列「${description}」應指向補記支出`);
    assert.equal(stored.channel, "csv", `補記支出「${description}」來源應為 csv`);
    assert.equal(stored.category_id, categoryId, `補記支出「${description}」分類不符`);
    assert.equal(stored.title, description, `補記支出項目應為「${description}」`);
    const after = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.equal(after[0]?.count, (before[0]?.count ?? 0) + 1, "補記帳單列應只新增一筆交易");
    this.transactions[description] = { id: transactionId, version: stored.version };
    this.lastResponse = response;
  },
);

// T215：補記已確認批次中的帳單列；拒絕時列與交易數必須維持原狀。
When(
  '{string} 把 {string} 這一列補記為分類 {string}',
  async function (this: LedgerWorld, userName: string, description: string, categoryName: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row?.id && row.batchId, `world.importRows 找不到帳單列「${description}」，請先確認匯入帳單`);
    const categoryId = await ensureCategory(user.ledgerId, categoryName);
    const [beforeRow] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM statement_import_rows
        WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(beforeRow, `資料庫找不到帳單列「${description}」`);
    const [beforeCount] = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );

    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/backfill`, {
      cookie: user.cookie,
      body: { categoryId, title: description },
    });
    this.lastResponse = response;

    const [afterRow] = await query<{ status: string; transaction_id: string | null; channel: string | null; category_id: string | null; title: string; version: number | null }>(
      `SELECT r.status::text AS status, r.transaction_id, t.created_via::text AS channel, t.category_id, t.title, t.version
         FROM statement_import_rows r
         LEFT JOIN transactions t ON t.transaction_id = r.transaction_id AND t.ledger_id = r.ledger_id
        WHERE r.row_id = $1 AND r.batch_id = $2 AND r.ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(afterRow, `資料庫找不到補記後帳單列「${description}」`);
    const [afterCount] = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );

    if (response.status === 200 || response.status === 201) {
      assert.equal(afterRow.status, "backfilled", `成功補記後帳單列「${description}」應為 backfilled`);
      assert.ok(afterRow.transaction_id, `補記帳單列「${description}」應關聯新支出`);
      assert.equal(afterRow.channel, "csv", `補記支出「${description}」來源應為 csv`);
      assert.equal(afterRow.category_id, categoryId, `補記支出「${description}」分類不符`);
      assert.equal(afterRow.title, description, `補記支出項目應為「${description}」`);
      assert.equal(afterCount?.count, (beforeCount?.count ?? 0) + 1, "成功補記帳單列應只新增一筆交易");
      assert.ok(afterRow.version !== null, `補記支出「${description}」缺少版本`);
      this.transactions[description] = { id: afterRow.transaction_id, version: afterRow.version };
    } else {
      assert.ok(response.status >= 400, `補記帳單列應成功或被拒絕，實際狀態 ${response.status}`);
      assert.deepEqual(
        { status: afterRow.status, transaction_id: afterRow.transaction_id },
        beforeRow,
        `補記失敗時帳單列「${description}」必須維持不變`,
      );
      assert.equal(afterCount?.count, beforeCount?.count, "補記失敗時交易數必須維持不變");
    }
  },
);

// T210：更新目前帳單批次的摘要欄位對應；已確認批次保持原狀。
When(
  '{string} 把這批帳單的摘要欄位對應為 {string}',
  async function (this: LedgerWorld, userName: string, descriptionColumn: string) {
    const user = await this.user(userName);
    const batch = this.batches.current;
    assert.ok(batch?.id, "尚未準備目前帳單批次");
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const [before] = await query<{ status: string; version: number; column_mapping: { date: string; amount: string; description: string } }>(
      `SELECT status::text AS status, version, column_mapping
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batch.id, user.ledgerId],
    );
    assert.ok(before, "資料庫找不到目前帳單批次");

    const response = await apiRequest("PUT", `/statement-imports/${batch.id}/column-mapping`, {
      cookie: user.cookie,
      ifMatch: batch.version ?? before.version,
      body: { ...before.column_mapping, description: descriptionColumn },
    });
    this.lastResponse = response;

    const [after] = await query<{ status: string; version: number; column_mapping: { date: string; amount: string; description: string } }>(
      `SELECT status::text AS status, version, column_mapping
         FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batch.id, user.ledgerId],
    );
    assert.ok(after, "資料庫找不到目前帳單批次");
    if (before.status === "previewing") {
      assert.equal(response.status, 200, `更新帳單摘要欄位失敗（${response.status}）：${JSON.stringify(response.body)}`);
      assert.equal(after.status, "previewing", "更新欄位對應後批次應維持預覽狀態");
      assert.equal(after.column_mapping.description, descriptionColumn, "資料庫摘要欄位對應不符");
      assert.equal(after.version, response.body.version, "資料庫版本應與 API 回應一致");
      this.batches.current = { ...batch, version: after.version };
      this.imports.current = this.batches.current;
    } else {
      assert.equal(after.status, before.status, "已確認批次狀態不得改變");
      assert.equal(after.version, before.version, "已確認批次版本不得改變");
      assert.deepEqual(after.column_mapping, before.column_mapping, "已確認批次欄位對應不得改變");
    }
  },
);

// T205：忽略已確認批次中的帳單列，並確認列狀態改變但帳務收支不變。
Given(
  "{string} 已忽略 {string} 這一列",
  async function (this: LedgerWorld, userName: string, description: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row, `world.importRows 找不到帳單列「${description}」，請先確認匯入帳單`);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/ignore`, {
      cookie: user.cookie,
    });
    assert.equal(response.status, 200, `忽略帳單列「${description}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body.row?.status, "ignored", `API 帳單列「${description}」應為 ignored`);
    assert.equal(response.body.transaction, null, "忽略帳單列不得建立交易");

    const [stored] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM statement_import_rows
        WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到帳單列「${description}」`);
    assert.equal(stored.status, "ignored", `資料庫帳單列「${description}」應為 ignored`);
    assert.equal(stored.transaction_id, null, "忽略帳單列不得關聯交易");

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(changedTables(before, after).filter((table) =>
      ["transactions", "refunds", "refund_allocations", "debts", "settlements"].includes(table),
    ), [], "忽略帳單列不得改變帳本收支或債務結清");
    this.importRows[description] = { ...row, status: "ignored" };
    this.lastResponse = response;
  },
);

// T203：確認目前已完成欄位對應的帳單批次，並以 API 與資料庫確認列判定。
Given(
  "{string} 已確認匯入這批帳單",
  async function (this: LedgerWorld, userName: string) {
    const user = await this.user(userName);
    const batch = this.imports.current;
    assert.ok(batch?.id, "尚未準備目前帳單批次");

    const confirmed = await apiRequest("POST", `/statement-imports/${batch.id}/confirm`, { cookie: user.cookie });
    assert.equal(confirmed.status, 200, `確認目前帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);

    const reread = await apiRequest("GET", `/statement-imports/${batch.id}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, "重新讀取目前帳單失敗");
    assert.equal(reread.body.status, "confirmed", "帳單批次應為 confirmed");
    const apiRows = reread.body.rows as Array<{ rowId: string; description: string; status: string }>;
    assert.ok(Array.isArray(apiRows), "確認後帳單應回傳列判定");

    const [storedBatch] = await query<{ status: string }>(
      `SELECT status::text AS status FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batch.id, user.ledgerId],
    );
    assert.ok(storedBatch, "資料庫找不到目前帳單批次");
    assert.equal(storedBatch.status, "confirmed", "資料庫帳單批次應為 confirmed");
    const storedRows = await query<{ row_id: string; description: string; status: string }>(
      `SELECT row_id, description, status::text AS status FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batch.id, user.ledgerId],
    );
    assert.equal(storedRows.length, apiRows.length, "資料庫帳單列數應與 API 相同");
    for (const [index, apiRow] of apiRows.entries()) {
      const stored = storedRows[index];
      assert.ok(stored, `資料庫缺少第 ${index + 1} 列`);
      assert.equal(stored.row_id, apiRow.rowId);
      assert.equal(stored.description, apiRow.description);
      assert.equal(stored.status, apiRow.status);
      this.importRows[apiRow.description] = { id: apiRow.rowId, batchId: batch.id };
    }

    this.imports.current = { ...batch, version: confirmed.body.version };
    this.lastResponse = confirmed;
  },
);

// T206：把已確認批次中的帳單列連到既有交易，並確認列與交易的權威關聯。
Given(
  "{string} 已把 {string} 這一列連到 {string}",
  async function (this: LedgerWorld, userName: string, description: string, title: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row?.id && row.batchId, `world.importRows 找不到帳單列「${description}」，請先確認匯入帳單`);
    const transaction = this.transactions[title];
    assert.ok(transaction?.id, `world.transactions 找不到既有交易「${title}」`);

    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/link`, {
      cookie: user.cookie,
      body: { transactionId: transaction.id },
    });
    assert.equal(response.status, 200, `連結帳單列「${description}」至「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const [stored] = await query<{ status: string; transaction_id: string | null; transaction_title: string | null; transaction_version: number | null }>(
      `SELECT r.status::text AS status, r.transaction_id, t.title AS transaction_title, t.version AS transaction_version
         FROM statement_import_rows r
         LEFT JOIN transactions t ON t.transaction_id = r.transaction_id AND t.ledger_id = r.ledger_id
        WHERE r.row_id = $1 AND r.batch_id = $2 AND r.ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到帳單列「${description}」`);
    assert.equal(stored.status, "linked", `帳單列「${description}」應為 linked`);
    assert.equal(stored.transaction_id, transaction.id, `帳單列「${description}」應指向交易「${title}」`);
    assert.equal(stored.transaction_title, title, `連結目標應為既有交易「${title}」`);
    assert.ok(stored.transaction_version !== null, `資料庫找不到連結目標交易「${title}」`);
    this.importRows[description] = { ...row, transactionId: transaction.id };
    this.transactions[title] = { ...transaction, version: stored.transaction_version };
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = response;
  },
);

// T213：重試目前帳單批次；只允許重新判定原為 unprocessable 的列。
When(
  '{string} 重試這批帳單',
  async function (this: LedgerWorld, userName: string) {
    const user = await this.user(userName);
    const batch = this.batches.current;
    assert.ok(batch?.id, "尚未準備目前帳單批次");
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const beforeRows = await query<Record<string, unknown>>(
      `SELECT * FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batch.id, user.ledgerId],
    );
    const beforeTransactions = await query<Record<string, unknown>>(
      `SELECT * FROM transactions WHERE ledger_id = $1::uuid ORDER BY transaction_id`,
      [user.ledgerId],
    );
    const [beforeBatch] = await query<Record<string, unknown>>(
      `SELECT * FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batch.id, user.ledgerId],
    );
    assert.ok(beforeBatch, "資料庫找不到目前帳單批次");

    const response = await apiRequest("POST", `/statement-imports/${batch.id}/retry`, { cookie: user.cookie });
    this.lastResponse = response;

    const afterRows = await query<Record<string, unknown>>(
      `SELECT * FROM statement_import_rows
        WHERE batch_id = $1 AND ledger_id = $2 ORDER BY row_number`,
      [batch.id, user.ledgerId],
    );
    const afterTransactions = await query<Record<string, unknown>>(
      `SELECT * FROM transactions WHERE ledger_id = $1::uuid ORDER BY transaction_id`,
      [user.ledgerId],
    );
    const [afterBatch] = await query<Record<string, unknown>>(
      `SELECT * FROM statement_imports WHERE batch_id = $1 AND ledger_id = $2`,
      [batch.id, user.ledgerId],
    );
    assert.ok(afterBatch, "重試後資料庫找不到目前帳單批次");

    assert.deepEqual(afterTransactions, beforeTransactions, "重試帳單不得新增或修改交易");
    if (beforeBatch.status !== "confirmed" || response.status !== 200) {
      assert.deepEqual(afterRows, beforeRows, "未確認或重試失敗時帳單列必須維持不變");
      assert.deepEqual(afterBatch, beforeBatch, "未確認或重試失敗時帳單批次必須維持不變");
      return;
    }

    assert.equal(afterRows.length, beforeRows.length, "重試不得增刪帳單列");
    for (const [index, beforeRow] of beforeRows.entries()) {
      const afterRow = afterRows[index];
      assert.ok(afterRow, `重試後缺少第 ${index + 1} 列`);
      if (beforeRow.status !== "unprocessable") {
        assert.deepEqual(afterRow, beforeRow, `原狀態為 ${String(beforeRow.status)} 的第 ${index + 1} 列不得改變`);
      }
    }
  },
);

// T214：把帳單列連到既有交易；成功時列與目標交易呈現已對帳，失敗時兩者不變。
When(
  '{string} 把 {string} 這一列連到 {string}',
  async function (this: LedgerWorld, userName: string, description: string, title: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row?.id && row.batchId, `world.importRows 找不到帳單列「${description}」`);
    const transaction = this.transactions[title];
    assert.ok(transaction?.id, `world.transactions 找不到既有交易「${title}」`);

    const [beforeRow] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM statement_import_rows
        WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(beforeRow, `資料庫找不到帳單列「${description}」`);
    const [beforeTransaction] = await query<{ version: number; linked_rows: number }>(
      `SELECT t.version, COUNT(r.row_id)::int AS linked_rows
         FROM transactions t
         LEFT JOIN statement_import_rows r ON r.transaction_id = t.transaction_id AND r.ledger_id = t.ledger_id
        WHERE t.transaction_id = $1 AND t.ledger_id = $2
        GROUP BY t.transaction_id, t.version`,
      [transaction.id, user.ledgerId],
    );
    assert.ok(beforeTransaction, `資料庫找不到既有交易「${title}」`);
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);

    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/link`, {
      cookie: user.cookie,
      ifMatch: beforeTransaction.version,
      body: { transactionId: transaction.id },
    });
    this.lastResponse = response;

    const [afterRow] = await query<{ status: string; transaction_id: string | null }>(
      `SELECT status::text AS status, transaction_id FROM statement_import_rows
        WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(afterRow, `連結後資料庫找不到帳單列「${description}」`);
    const [afterTransaction] = await query<{ version: number; linked_rows: number }>(
      `SELECT t.version, COUNT(r.row_id)::int AS linked_rows
         FROM transactions t
         LEFT JOIN statement_import_rows r ON r.transaction_id = t.transaction_id AND r.ledger_id = t.ledger_id
        WHERE t.transaction_id = $1 AND t.ledger_id = $2
        GROUP BY t.transaction_id, t.version`,
      [transaction.id, user.ledgerId],
    );
    assert.ok(afterTransaction, `連結後資料庫找不到交易「${title}」`);

    if (response.status === 200) {
      assert.equal(afterRow.status, "linked", `成功時帳單列「${description}」應為 linked`);
      assert.equal(afterRow.transaction_id, transaction.id, `帳單列「${description}」應連到「${title}」`);
      assert.ok(afterTransaction.linked_rows > 0, `交易「${title}」應呈現已對帳`);
      this.importRows[description] = { ...row, transactionId: transaction.id, status: "linked" };
      this.transactions[title] = { ...transaction, version: afterTransaction.version };
    } else {
      assert.deepEqual(afterRow, beforeRow, `連結失敗時帳單列「${description}」必須維持不變`);
      assert.equal(afterTransaction.version, beforeTransaction.version, `連結失敗時交易「${title}」必須維持不變`);
      assert.equal(afterTransaction.linked_rows, beforeTransaction.linked_rows, `連結失敗時交易「${title}」對帳狀態必須維持不變`);
    }
  },
);

// T217：把退款待處理帳單列轉為原消費退款；成功時列標為 refund_resolved，失敗時列、原消費與退款資料不變。
When(
  '{string} 把 {string} 這一列連到原消費 {string}',
  async function (this: LedgerWorld, userName: string, description: string, title: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row?.id && row.batchId, `world.importRows 找不到帳單列「${description}」`);
    const transaction = this.transactions[title];
    assert.ok(transaction?.id, `world.transactions 找不到原消費「${title}」`);

    const [beforeRow] = await query<{ status: string; refund_id: string | null; transaction_id: string | null; transaction_date: string; amount: number }>(
      `SELECT status::text AS status, refund_id, transaction_id,
              to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, amount
         FROM statement_import_rows WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(beforeRow, `資料庫找不到帳單列「${description}」`);
    const [beforeTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transaction.id, user.ledgerId],
    );
    assert.ok(beforeTransaction, `資料庫找不到原消費「${title}」`);
    const beforeRefunds = await query<Record<string, unknown>>(
      `SELECT * FROM refunds WHERE transaction_id = $1 AND ledger_id = $2 ORDER BY refund_date, created_at`,
      [transaction.id, user.ledgerId],
    );
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;

    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/refund`, {
      cookie: user.cookie,
      body: { transactionId: transaction.id },
    });
    this.lastResponse = response;

    const [afterRow] = await query<{ status: string; refund_id: string | null; transaction_id: string | null }>(
      `SELECT status::text AS status, refund_id, transaction_id FROM statement_import_rows
        WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [row.id, row.batchId, user.ledgerId],
    );
    assert.ok(afterRow, `操作後資料庫找不到帳單列「${description}」`);
    const [afterTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transaction.id, user.ledgerId],
    );
    assert.ok(afterTransaction, `操作後資料庫找不到原消費「${title}」`);
    const afterRefunds = await query<Record<string, unknown>>(
      `SELECT * FROM refunds WHERE transaction_id = $1 AND ledger_id = $2 ORDER BY refund_date, created_at`,
      [transaction.id, user.ledgerId],
    );
    const after = await takeSnapshot(user.ledgerId);

    if (response.status === 200) {
      assert.equal(beforeRow.status, "refund_pending", `帳單列「${description}」必須為退款待處理`);
      assert.equal(afterRow.status, "refund_resolved", `帳單列「${description}」應標示已轉退款`);
      assert.ok(afterRow.refund_id, "成功轉退款後帳單列必須關聯退款");
      assert.equal(afterRow.transaction_id, null, "轉退款列不得關聯一般交易");
      assert.equal(afterTransaction.amount, beforeTransaction.amount, `原消費「${title}」金額不得因退款改變`);
      const created = afterRefunds.find((refund) => refund.refund_id === afterRow.refund_id);
      assert.ok(created, "帳單列關聯的退款必須存在");
      assert.equal(created.transaction_id, transaction.id, "退款必須指向指定原消費");
      assert.equal(String(created.refund_date).slice(0, 10), beforeRow.transaction_date, "退款日期應等於帳單列日期");
      assert.equal(Number(created.amount), Number(beforeRow.amount), "退款金額應等於帳單列金額");
      assert.equal(afterRefunds.length, beforeRefunds.length + 1, "轉退款應新增一筆退款");
      assert.deepEqual(
        after.transactions.map((item) => item.transaction_id),
        before.transactions.map((item) => item.transaction_id),
        "轉退款不得新增交易",
      );
      this.importRows[description] = { ...row, refundId: afterRow.refund_id, status: "refund_resolved" };
    } else {
      assert.deepEqual(afterRow, { status: beforeRow.status, refund_id: beforeRow.refund_id, transaction_id: beforeRow.transaction_id }, "退款操作失敗時帳單列必須維持不變");
      assert.equal(afterTransaction.amount, beforeTransaction.amount, "退款操作失敗時原消費金額必須維持不變");
      assert.equal(afterTransaction.version, beforeTransaction.version, "退款操作失敗時原消費版本必須維持不變");
      assert.deepEqual(afterRefunds, beforeRefunds, "退款操作失敗時退款資料必須維持不變");
      assert.deepEqual(after, before, "退款操作失敗時帳本必須維持不變");
    }
  },
);

// T218：讀取隨機不存在的批次，不洩漏批次/列資料，也不得改變帳本。
When(
  '{string} 查看一個不存在的帳單批次',
  async function (this: LedgerWorld, userName: string) {
    const user = await this.user(userName);
    const before = await takeSnapshot(user.ledgerId);
    const response = await apiRequest("GET", `/statement-imports/${randomUUID()}`, {
      cookie: user.cookie,
    });
    this.lastResponse = response;

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(changedTables(before, after), [], "查看不存在的帳單批次不得改變帳本");
    assert.equal(
      JSON.stringify(response.body).match(/"(?:batch|rows?)"\s*:/gi)?.length ?? 0,
      0,
      "查看不存在的帳單批次不得洩漏批次或帳單列資料",
    );
  },
);

// 2026-11-06 帳單對帳改版補上的句型。
When("{string} 取消這批帳單的預覽", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const batch = this.imports.current;
  assert.ok(batch?.id, "尚未準備目前帳單批次");
  this.lastResponse = await apiRequest("DELETE", `/statement-imports/${batch.id}`, { cookie: user.cookie });
});
Then("這批帳單已不存在", async function (this: LedgerWorld) {
  assert.equal(this.lastResponse?.status, 204, `取消預覽應成功：${JSON.stringify(this.lastResponse?.body)}`);
  const user = await this.user();
  const batch = this.imports.current;
  assert.ok(batch?.id, "尚未準備目前帳單批次");
  const reread = await apiRequest("GET", `/statement-imports/${batch.id}`, { cookie: user.cookie });
  assert.equal(reread.status, 404, "取消後不應再讀得到批次");
  const [rows] = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM statement_import_rows WHERE batch_id = $1", [batch.id]);
  assert.equal(rows?.count, 0, "取消後不應留下帳單列");
});
async function confirmWithEvent(world: LedgerWorld, userName: string, eventKey: string) {
  const user = await world.user(userName);
  const batch = world.imports.current;
  assert.ok(batch?.id, "尚未準備目前帳單批次");
  return apiRequest("POST", `/statement-imports/${batch.id}/confirm`, { cookie: user.cookie, idempotencyKey: eventKey });
}
Given("{string} 已以來源事件 {string} 確認匯入這批帳單", async function (this: LedgerWorld, userName: string, eventKey: string) {
  const response = await confirmWithEvent(this, userName, eventKey);
  assert.equal(response.status, 200, `來源事件「${eventKey}」首次應成功：${JSON.stringify(response.body)}`);
  this.sourceEventResponses[eventKey] = { status: response.status, body: response.body };
});
When("{string} 以來源事件 {string} 確認匯入這批帳單", async function (this: LedgerWorld, userName: string, eventKey: string) {
  this.lastResponse = await confirmWithEvent(this, userName, eventKey);
});
Given("{string} 已選擇付款來源 {string} 並上傳第二份相同的帳單預覽", async function (this: LedgerWorld, userName: string, sourceName: string) {
  const user = await this.user(userName);
  const filePath = this.csvFiles[sourceName];
  assert.ok(filePath, "尚未準備帳單檔");
  const form = new FormData();
  form.set("paymentSourceId", await ensurePaymentSource(user.ledgerId, sourceName));
  form.set("file", new Blob([await readFile(filePath)], { type: "text/csv" }), `${sourceName}-第二份.csv`);
  form.set("columnMapping", JSON.stringify({ date: "交易日", amount: "消費金額", description: "商店" }));
  const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
  assert.equal(uploaded.status, 201, `上傳第二份帳單失敗：${JSON.stringify(uploaded.body)}`);
  this.imports.second = { id: uploaded.body.batchId, paymentSource: sourceName };
});
When("{string} 確認匯入第二份相同的帳單預覽", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const batch = this.imports.second;
  assert.ok(batch?.id, "尚未準備第二份帳單");
  this.lastResponse = await apiRequest("POST", `/statement-imports/${batch.id}/confirm`, { cookie: user.cookie });
});
Then("第二份帳單的每一列都標示為重複", async function (this: LedgerWorld) {
  assert.equal(this.lastResponse?.status, 200, `確認第二份應成功：${JSON.stringify(this.lastResponse?.body)}`);
  const rows = this.lastResponse?.body.rows as Array<{ description: string; status: string; previousResult: unknown }>;
  assert.ok(rows.length > 0, "第二份帳單沒有列");
  for (const row of rows) {
    assert.equal(row.status, "duplicate", `「${row.description}」應標示為重複`);
    assert.ok(row.previousResult, `「${row.description}」缺少前次結果`);
  }
});
Then("補記的 {string} 付款方式是信用卡", async function (this: LedgerWorld, title: string) {
  const user = await this.user();
  const [row] = await query<{ payment_method: string }>("SELECT payment_method::text AS payment_method FROM transactions WHERE ledger_id = $1::uuid AND title = $2", [user.ledgerId, title]);
  assert.equal(row?.payment_method, "credit_card", "付款方式不符");
});

// 2026-11-07：退款列轉成退款，並把退款記進 world.refunds，之後可用退款句型刪除。
Given(
  "{string} 已把 {string} 這一列連到原消費 {string}",
  async function (this: LedgerWorld, userName: string, description: string, title: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row?.id && row.batchId, `world.importRows 找不到帳單列「${description}」`);
    const transaction = this.transactions[title];
    assert.ok(transaction?.id, `world.transactions 找不到原消費「${title}」`);
    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/refund`, {
      cookie: user.cookie,
      body: { transactionId: transaction.id },
    });
    assert.equal(response.status, 200, `帳單列「${description}」轉退款失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const refund = response.body.refund as { refundId: string; refundDate: string; amount: number };
    const version = response.body.transaction?.version;
    if (typeof version === "number") transaction.version = version;
    const refunds = (this.refunds[title] ??= []);
    refunds.push({ id: refund.refundId, refundDate: refund.refundDate, amount: refund.amount });
    this.importRows[description] = { ...row, refundId: refund.refundId, status: "refund_resolved" };
  },
);

// 2026-11-07：復原帳單列。成功時列不再關聯交易或退款；失敗時帳本不變。
When(
  "{string} 復原 {string} 這一列",
  async function (this: LedgerWorld, userName: string, description: string) {
    const user = await this.user(userName);
    const row = this.importRows[description];
    assert.ok(row?.id && row.batchId, `world.importRows 找不到帳單列「${description}」`);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const response = await apiRequest("POST", `/statement-imports/${row.batchId}/rows/${row.id}/undo`, { cookie: user.cookie });
    this.lastResponse = response;
    const [stored] = await query<{ status: string; transaction_id: string | null; refund_id: string | null }>(
      `SELECT status::text AS status, transaction_id, refund_id FROM statement_import_rows WHERE row_id = $1 AND ledger_id = $2`,
      [row.id, user.ledgerId],
    );
    assert.ok(stored, `資料庫找不到帳單列「${description}」`);
    if (response.status === 200) {
      assert.equal(response.body.row?.status, stored.status, "API 回傳的狀態應與資料庫一致");
      assert.deepEqual({ transactionId: stored.transaction_id, refundId: stored.refund_id }, { transactionId: null, refundId: null }, "復原後列不應關聯交易或退款");
      this.importRows[description] = { ...row, status: stored.status, refundId: null };
    } else {
      assert.deepEqual(await takeSnapshot(user.ledgerId), before, "復原失敗時帳本必須維持不變");
    }
  },
);
