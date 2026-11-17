// 權威 DSL：specs/truth/features/backend/總覽與查詢/dsl.md（N01 單月花費去向與精確篩選句型）
// 本檔只承接該 dsl.md 中 N01 的句型；其餘總覽與查詢句型在 總覽與查詢.steps.ts。
import assert from "node:assert/strict";
import { Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { apiRequest, testEndpoint, type ApiPayload } from "../support/api-client";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { decodeEscapes, parseAmount, parseDate } from "../../shared/parse";
import { ensureCategory } from "../../shared/reference-data";

type Totals = { grossExpense: number; refunds: number; expense: number; expenseCount: number; refundCount: number };
type Group = {
  key: string; label: string; filter: Record<string, string>; month: Totals;
  comparisonCurrent: number | null; comparisonPrevious: number | null; difference: number | null;
  inSelectedMonth: boolean; previousOnly: boolean; share: number | null; children?: Group[];
};
type Spending = {
  month: string; asOf: string; monthState: "past" | "current" | "future";
  monthPeriod: { from: string; to: string }; includesFutureDated: boolean; totals: Totals;
  comparison: null | {
    basis: "full_month" | "month_to_date";
    current: { from: string; to: string; totals: Totals };
    previous: { month: string; from: string; to: string; totals: Totals };
    difference: number; changePercent: number | null; previousState: "positive" | "zero" | "negative" | "no_records";
  };
  shareAvailable: Partial<Record<Mode, boolean>>;
  groups: Partial<Record<Mode, Group[]>>;
};
type Mode = "category" | "merchant" | "title";
const MODES: Record<string, Mode> = { 分類: "category", 商家: "merchant", 項目: "title" };
const EXPENSE_KINDS = ["expense", "split_payment", "paid_by_other"];

function spendingOf(world: LedgerWorld): Spending {
  const response = world.lastResponse;
  assert.ok(response, "尚未查看花費去向");
  assert.equal(response.status, 200, `查看花費去向應成功（${response.status}）：${JSON.stringify(response.body)}`);
  return response.body as Spending;
}

const yesNo = (value: string) => {
  assert.ok(value === "是" || value === "否", `只接受「是」或「否」：${value}`);
  return value === "是";
};
const percentText = (value: number | null) => (value === null ? "—" : `${value}%`);
const periodText = (period: { from: string; to: string }) => `${period.from} 至 ${period.to}`;

/** `category:{餐飲}`、`category:{餐飲}:direct` 中的 `{名稱}` 換成該帳本分類識別。 */
async function resolveKey(ledgerId: string, text: string): Promise<string> {
  let result = text;
  for (const match of text.matchAll(/\{(?!U\+)([^}]+)\}/g)) {
    const [row] = await query<{ category_id: string }>(
      "SELECT category_id FROM categories WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1",
      [ledgerId, match[1]],
    );
    assert.ok(row, `找不到分類「${match[1]}」`);
    result = result.replace(match[0], row.category_id);
  }
  return decodeEscapes(result);
}

async function viewSpending(world: LedgerWorld, userName: string, queryText: string) {
  const user = await world.user(userName);
  world.lastResponse = await apiRequest("GET", `/analysis/month${queryText ? `?${queryText}` : ""}`, { cookie: user.cookie });
}

/** 權威重算：期間內的消費（交易日期）與退款（退款日期、原消費為一般支出或代墊付款）。 */
async function storedTotals(ledgerId: string, from: string, to: string) {
  const [spent] = await query<{ gross: number; count: number }>(
    `SELECT COALESCE(SUM(amount), 0)::int AS gross, COUNT(*)::int AS count FROM transactions
      WHERE ledger_id = $1 AND kind::text = ANY($2::text[]) AND transaction_date BETWEEN $3::date AND $4::date`,
    [ledgerId, EXPENSE_KINDS, from, to],
  );
  const [refunded] = await query<{ refunds: number; count: number }>(
    `SELECT COALESCE(SUM(r.self_amount), 0)::int AS refunds, COUNT(*)::int AS count
       FROM refunds r JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id
      WHERE r.ledger_id = $1 AND t.kind::text IN ('expense', 'split_payment') AND r.refund_date BETWEEN $2::date AND $3::date`,
    [ledgerId, from, to],
  );
  return { grossExpense: spent!.gross, refunds: refunded!.refunds, expense: spent!.gross - refunded!.refunds, expenseCount: spent!.count, refundCount: refunded!.count };
}

// ── Given ──────────────────────────────────────────────────────────────

// `現在是台北時間 {日期} {時間}`
// 設定被測伺服器的測試時鐘並讀回確認；情境開始時的 Before 會還原預設時鐘。
Given(/^現在是台北時間 (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/, async function (this: LedgerWorld, date: string, time: string) {
  const iso = `${parseDate(date)}T${time}:00+08:00`;
  const response = await testEndpoint("PUT", "clock", { now: iso });
  assert.equal(response.status, 200, `設定測試時鐘失敗（${response.status}）`);
  const check = await (await testEndpoint("GET", "clock")).json() as { now: string };
  assert.equal(new Date(check.now).getTime(), new Date(iso).getTime(), "測試伺服器時鐘未生效");
  this.today = date;
});

// `"{項目}" 的資料庫原始欄位改為：`
// 直接改寫資料庫，模擬舊資料或匯入資料中無法經由 API 建出的值（前後空白、全空白商家）。
// 資料庫限制支出必有分類（ck_transactions_expense_category），因此不提供改成未分類。
Given("{string} 的資料庫原始欄位改為：", async function (this: LedgerWorld, title: string, table: DataTable) {
  const user = await this.user();
  const transaction = this.transactions[title];
  assert.ok(transaction, `找不到收支「${title}」，請先以 Given 建立`);
  for (const row of table.hashes()) {
    const field = row["欄位"]?.trim();
    const raw = row["值"] ?? "";
    if (field === "商家") {
      const value = raw.trim() === "（空）" ? null : decodeEscapes(raw.trim());
      await query("UPDATE transactions SET merchant = $1 WHERE ledger_id = $2 AND transaction_id = $3", [value, user.ledgerId, transaction.id]);
      const [stored] = await query<{ merchant: string | null }>("SELECT merchant FROM transactions WHERE transaction_id = $1", [transaction.id]);
      assert.equal(stored?.merchant, value, `「${title}」的商家未寫入資料庫`);
    } else if (field === "項目") {
      const value = decodeEscapes(raw.trim());
      assert.ok(value.length > 0, "項目不可為空");
      await query("UPDATE transactions SET title = $1 WHERE ledger_id = $2 AND transaction_id = $3", [value, user.ledgerId, transaction.id]);
      const [stored] = await query<{ title: string }>("SELECT title FROM transactions WHERE transaction_id = $1", [transaction.id]);
      assert.equal(stored?.title, value, `「${title}」的項目未寫入資料庫`);
    } else {
      assert.fail(`不支援的欄位：${field}`);
    }
  }
});

// `"{使用者}" 在 {日期} 有 {筆數} 筆商家 "{商家}" 的支出 "{項目}"，每筆 {金額}`
// 逐筆 POST /transactions，項目依序為「{項目} 1」…「{項目} N」；分類「餐飲」、付款來源「現金」。
Given(
  "{string} 在 {date} 有 {int} 筆商家 {string} 的支出 {string}，每筆 {amount}",
  async function (this: LedgerWorld, userName: string, date: string, count: number, merchant: string, title: string, amount: number) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    for (let index = 1; index <= count; index++) {
      const itemTitle = `${title} ${index}`;
      const response = await apiRequest("POST", "/transactions", {
        cookie: user.cookie,
        body: { kind: "expense", amount, title: itemTitle, transactionDate: date, categoryId, merchant },
      });
      assert.equal(response.status, 201, `建立「${itemTitle}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
      this.transactions[itemTitle] = { id: response.body.transactionId, version: 1 };
    }
    const [stored] = await query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM transactions WHERE ledger_id = $1 AND merchant = $2 AND transaction_date = $3::date",
      [user.ledgerId, merchant, date],
    );
    assert.equal(stored?.count, count, "大量支出的權威筆數不符");
  },
);

// ── When ───────────────────────────────────────────────────────────────

// `"{使用者}" 查看 {月份}的花費去向`
When("{string} 查看 {month}的花費去向", async function (this: LedgerWorld, userName: string, month: string) {
  await viewSpending(this, userName, new URLSearchParams({ month }).toString());
});

// `"{使用者}" 查看本月花費去向`：不帶 month，由伺服器依測試時鐘決定本月。
When("{string} 查看本月花費去向", async function (this: LedgerWorld, userName: string) {
  await viewSpending(this, userName, "");
});

// `"{使用者}" 以查詢字串 "{查詢字串}" 查看花費去向`：原樣送出（已編碼），供分組子集與拒絕情境使用。
When("{string} 以查詢字串 {string} 查看花費去向", async function (this: LedgerWorld, userName: string, queryText: string) {
  await viewSpending(this, userName, queryText);
});

// `"{使用者}" 以查詢字串 "{查詢字串}" 搜尋所有紀錄`
// 原樣送出（已編碼）；`{分類:名稱}` 換成分類識別。用於重複參數與格式錯誤等無法用條件表表達的情境。
When("{string} 以查詢字串 {string} 搜尋所有紀錄", async function (this: LedgerWorld, userName: string, queryText: string) {
  const user = await this.user(userName);
  let resolved = queryText;
  for (const match of queryText.matchAll(/\{分類:([^}]+)\}/g)) {
    resolved = resolved.replace(match[0], await ensureCategory(user.ledgerId, match[1]!, "expense"));
  }
  this.lastResponse = await apiRequest("GET", `/records?${resolved}`, { cookie: user.cookie });
  this.memo.lastRecordsUrl = `/records?${resolved}`;
  this.memo.lastRecordsQuery = { path: this.memo.lastRecordsUrl, cookie: user.cookie, response: this.lastResponse };
});

// ── Then：花費去向 ─────────────────────────────────────────────────────

// `花費去向的整月摘要如下：`
// 比對回應；並以資料庫重算整月，且整月淨額必須等於總覽與既有分析同月支出。
Then("花費去向的整月摘要如下：", async function (this: LedgerWorld, table: DataTable) {
  const body = spendingOf(this);
  const user = await this.user();
  const states: Record<string, Spending["monthState"]> = { 已過完: "past", 本月: "current", 未來: "future" };
  for (const row of table.hashes()) {
    const item = row["項目"]!.trim();
    const value = row["值"]!.trim();
    switch (item) {
      case "月份": assert.equal(body.month, value, "月份不符"); break;
      case "今天": assert.equal(body.asOf, parseDate(value), "asOf 不符"); break;
      case "月份狀態": assert.equal(body.monthState, states[value], "monthState 不符"); break;
      case "整月期間": assert.equal(periodText(body.monthPeriod), value, "monthPeriod 不符"); break;
      case "淨額": assert.equal(body.totals.expense, parseAmount(value), "整月淨額不符"); break;
      case "消費": assert.equal(body.totals.grossExpense, parseAmount(value), "整月消費不符"); break;
      case "退款": assert.equal(body.totals.refunds, parseAmount(value), "整月退款不符"); break;
      case "消費筆數": assert.equal(body.totals.expenseCount, Number(value), "整月消費筆數不符"); break;
      case "退款筆數": assert.equal(body.totals.refundCount, Number(value), "整月退款筆數不符"); break;
      case "含未來日期": assert.equal(body.includesFutureDated, yesNo(value), "includesFutureDated 不符"); break;
      default: assert.fail(`不支援的摘要項目：${item}`);
    }
  }
  assert.deepEqual(body.totals, await storedTotals(user.ledgerId, body.monthPeriod.from, body.monthPeriod.to), "整月摘要與資料庫重算不符");
  const overview = await apiRequest("GET", "/overview", { cookie: user.cookie, query: { month: body.month } });
  assert.equal(overview.status, 200, "讀取同月總覽失敗");
  assert.equal(body.totals.expense, overview.body.totals.expense, "整月淨額應等於總覽同月支出");
  const analysis = await apiRequest("GET", "/analysis", { cookie: user.cookie, query: { fromMonth: body.month, toMonth: body.month } });
  assert.equal(analysis.status, 200, "讀取同月分析失敗");
  assert.equal(body.totals.expense, analysis.body.monthly[0].expense, "整月淨額應等於既有分析同月支出");
});

// `花費去向的同期比較如下：`
Then("花費去向的同期比較如下：", async function (this: LedgerWorld, table: DataTable) {
  const body = spendingOf(this);
  const comparison = body.comparison;
  assert.ok(comparison, `應有同期比較：${JSON.stringify(body)}`);
  const user = await this.user();
  const bases: Record<string, string> = { 整月: "full_month", 月初至今: "month_to_date" };
  const states: Record<string, string> = { 正值: "positive", 為0: "zero", 負值: "negative", 無紀錄: "no_records" };
  for (const row of table.hashes()) {
    const item = row["項目"]!.trim();
    const value = row["值"]!.trim();
    switch (item) {
      case "基準": assert.equal(comparison.basis, bases[value], "basis 不符"); break;
      case "本期期間": assert.equal(periodText(comparison.current), value, "本期期間不符"); break;
      case "上期期間": assert.equal(periodText(comparison.previous), value, "上期期間不符"); break;
      case "上期月份": assert.equal(comparison.previous.month, value, "上期月份不符"); break;
      case "本期淨額": assert.equal(comparison.current.totals.expense, parseAmount(value), "本期淨額不符"); break;
      case "上期淨額": assert.equal(comparison.previous.totals.expense, parseAmount(value), "上期淨額不符"); break;
      case "差額": assert.equal(comparison.difference, parseAmount(value), "差額不符"); break;
      case "百分比": assert.equal(percentText(comparison.changePercent), value, "百分比不符"); break;
      case "上期狀態": assert.equal(comparison.previousState, states[value.replace(/\s/g, "")], "previousState 不符"); break;
      default: assert.fail(`不支援的比較項目：${item}`);
    }
  }
  assert.equal(comparison.difference, comparison.current.totals.expense - comparison.previous.totals.expense, "差額應為本期淨額減上期淨額");
  assert.deepEqual(comparison.current.totals, await storedTotals(user.ledgerId, comparison.current.from, comparison.current.to), "本期比較與資料庫重算不符");
  assert.deepEqual(comparison.previous.totals, await storedTotals(user.ledgerId, comparison.previous.from, comparison.previous.to), "上期比較與資料庫重算不符");
});

// `花費去向的百分比與既有分析同月相同`
// 已過完月份：月 API 的整月比較與 GET /analysis 同月的 comparison 為同一期間，金額與百分比都必須相同。
Then("花費去向的百分比與既有分析同月相同", async function (this: LedgerWorld) {
  const body = spendingOf(this);
  const comparison = body.comparison;
  assert.ok(comparison && comparison.basis === "full_month", `應為已過完月份的整月比較：${JSON.stringify(comparison)}`);
  const user = await this.user();
  const analysis = await apiRequest("GET", "/analysis", { cookie: user.cookie, query: { fromMonth: body.month, toMonth: body.month } });
  assert.equal(analysis.status, 200, "讀取同月分析失敗");
  const trend = analysis.body.comparison;
  assert.equal(trend.month, body.month, "既有分析比較月份不符");
  assert.equal(trend.previousMonth, comparison.previous.month, "既有分析上期月份不符");
  assert.equal(trend.expense, comparison.current.totals.expense, "本期淨額應與既有分析相同");
  assert.equal(trend.previousExpense, comparison.previous.totals.expense, "上期淨額應與既有分析相同");
  assert.equal(comparison.changePercent, trend.changePercent, "百分比應與既有分析相同");
});

// `花費去向沒有同期比較`
Then("花費去向沒有同期比較", function (this: LedgerWorld) {
  const body = spendingOf(this);
  assert.equal(body.comparison, null, "未來月份不應有同期比較");
  for (const groups of Object.values(body.groups)) {
    for (const group of groups ?? []) {
      assert.deepEqual([group.comparisonCurrent, group.comparisonPrevious, group.difference], [null, null, null], `「${group.label}」不應有比較數字`);
    }
  }
});

async function assertGroupRows(world: LedgerWorld, actual: Group[], table: DataTable, context: string) {
  const user = await world.user();
  const rows = table.hashes();
  assert.deepEqual(actual.map((group) => group.label), rows.map((row) => decodeEscapes(row["名稱"]!.trim())), `${context}的列名稱、數量或順序不符`);
  for (const [index, row] of rows.entries()) {
    const group = actual[index]!;
    const name = `${context}「${group.label}」`;
    for (const [column, rawValue] of Object.entries(row)) {
      const value = rawValue.trim();
      switch (column) {
        case "名稱": break;
        case "鍵": assert.equal(group.key, await resolveKey(user.ledgerId, value), `${name}的分組鍵不符`); break;
        case "整月淨額": assert.equal(group.month.expense, parseAmount(value), `${name}的整月淨額不符`); break;
        case "消費": assert.equal(group.month.grossExpense, parseAmount(value), `${name}的消費不符`); break;
        case "退款": assert.equal(group.month.refunds, parseAmount(value), `${name}的退款不符`); break;
        case "消費筆數": assert.equal(group.month.expenseCount, Number(value), `${name}的消費筆數不符`); break;
        case "退款筆數": assert.equal(group.month.refundCount, Number(value), `${name}的退款筆數不符`); break;
        case "本期同期": assert.equal(group.comparisonCurrent, value === "—" ? null : parseAmount(value), `${name}的本期同期不符`); break;
        case "上期同期": assert.equal(group.comparisonPrevious, value === "—" ? null : parseAmount(value), `${name}的上期同期不符`); break;
        case "差額": assert.equal(group.difference, value === "—" ? null : parseAmount(value), `${name}的差額不符`); break;
        case "占比": assert.equal(percentText(group.share), value, `${name}的占比不符`); break;
        case "本月有紀錄": assert.equal(group.inSelectedMonth, yesNo(value), `${name}的 inSelectedMonth 不符`); break;
        case "只有上期": assert.equal(group.previousOnly, yesNo(value), `${name}的 previousOnly 不符`); break;
        default: assert.fail(`不支援的欄位：${column}`);
      }
    }
    if (group.comparisonCurrent !== null && group.comparisonPrevious !== null) {
      assert.equal(group.difference, group.comparisonCurrent - group.comparisonPrevious, `${name}的差額應為本期同期減上期同期`);
    }
  }
}

// `花費去向的{模式}列如下：`（模式：分類／商家／項目）
// 頂層列逐列比對，列數與順序（伺服器預設排序）都要相同。
Then(/^花費去向的(分類|商家|項目)列如下：$/, async function (this: LedgerWorld, modeText: string, table: DataTable) {
  const body = spendingOf(this);
  const groups = body.groups[MODES[modeText]!];
  assert.ok(Array.isArray(groups), `回應缺少${modeText}分組`);
  await assertGroupRows(this, groups, table, `${modeText}列`);
});

// `花費去向分類 "{大類}" 的子列如下：`
Then("花費去向分類 {string} 的子列如下：", async function (this: LedgerWorld, parentName: string, table: DataTable) {
  const body = spendingOf(this);
  const parent = body.groups.category?.find((group) => group.label === parentName);
  assert.ok(parent, `找不到分類列「${parentName}」`);
  assert.ok(Array.isArray(parent.children), `分類「${parentName}」應有子列`);
  await assertGroupRows(this, parent.children, table, `「${parentName}」子列`);
  for (const child of parent.children) assert.equal(child.share, null, "子列不提供占比");
});

// `花費去向各模式的列加總等於整月摘要`
// 頂層列整月淨額、消費／退款筆數與比較數字加總都等於摘要；分類子列互斥拆解父列。
Then("花費去向各模式的列加總等於整月摘要", function (this: LedgerWorld) {
  const body = spendingOf(this);
  const modes = Object.entries(body.groups) as [Mode, Group[]][];
  assert.ok(modes.length > 0, "回應沒有任何分組模式");
  const sum = (groups: Group[], pick: (group: Group) => number | null) => groups.reduce((total, group) => total + (pick(group) ?? 0), 0);
  for (const [mode, groups] of modes) {
    assert.equal(sum(groups, (group) => group.month.expense), body.totals.expense, `${mode} 列淨額加總應等於整月淨額`);
    assert.equal(sum(groups, (group) => group.month.grossExpense), body.totals.grossExpense, `${mode} 列消費加總應等於整月消費`);
    assert.equal(sum(groups, (group) => group.month.expenseCount), body.totals.expenseCount, `${mode} 列消費筆數加總應等於整月消費筆數`);
    assert.equal(sum(groups, (group) => group.month.refundCount), body.totals.refundCount, `${mode} 列退款筆數加總應等於整月退款筆數`);
    assert.equal(new Set(groups.map((group) => group.key)).size, groups.length, `${mode} 分組鍵不得重複`);
    if (body.comparison) {
      assert.equal(sum(groups, (group) => group.comparisonCurrent), body.comparison.current.totals.expense, `${mode} 本期同期加總應等於本期淨額`);
      assert.equal(sum(groups, (group) => group.comparisonPrevious), body.comparison.previous.totals.expense, `${mode} 上期同期加總應等於上期淨額`);
    }
    for (const group of groups) {
      if (!group.children) continue;
      assert.equal(sum(group.children, (child) => child.month.expense), group.month.expense, `「${group.label}」子列淨額加總應等於父列`);
      assert.equal(sum(group.children, (child) => child.month.expenseCount), group.month.expenseCount, `「${group.label}」子列消費筆數加總應等於父列`);
      assert.equal(sum(group.children, (child) => child.month.refundCount), group.month.refundCount, `「${group.label}」子列退款筆數加總應等於父列`);
    }
  }
});

// `花費去向每一列依下鑽條件查詢所有紀錄都相符`
// 每個模式的每一列（含子列）：以 month＋recordType=expense＋filter 查 GET /records，淨額與消費／退款分項筆數相符、
// 總紀錄數＝消費＋退款；有比較時，再以 from／to 分別查本期與上期，與該列比較數字相符。
Then("花費去向每一列依下鑽條件查詢所有紀錄都相符", async function (this: LedgerWorld) {
  const body = spendingOf(this);
  const user = await this.user();
  const records = async (period: Record<string, string>, filter: Record<string, string>) => {
    const response = await apiRequest("GET", "/records", { cookie: user.cookie, query: { ...period, recordType: "expense", ...filter } });
    assert.equal(response.status, 200, `下鑽查詢失敗（${response.status}）：${JSON.stringify({ period, filter, body: response.body })}`);
    return response.body as ApiPayload;
  };
  const monthRecords = await records({ month: body.month }, {});
  assert.equal(monthRecords.totals.expense, body.totals.expense, "整月下鑽淨額不符");
  assert.deepEqual(monthRecords.counts, { expense: body.totals.expenseCount, income: 0, refund: body.totals.refundCount, debt: 0 }, "整月下鑽分項筆數不符");

  const all = Object.values(body.groups).flatMap((groups) => (groups ?? []).flatMap((group) => [group, ...(group.children ?? [])]));
  assert.ok(all.length > 0, "沒有可下鑽的列");
  for (const group of all) {
    const context = `「${group.label}」（${group.key}）`;
    const monthly = await records({ month: body.month }, group.filter);
    assert.equal(monthly.totals.expense, group.month.expense, `${context}整月下鑽淨額不符`);
    assert.deepEqual(monthly.counts, { expense: group.month.expenseCount, income: 0, refund: group.month.refundCount, debt: 0 }, `${context}整月下鑽分項筆數不符`);
    assert.equal(monthly.count, group.month.expenseCount + group.month.refundCount, `${context}總紀錄數應為消費＋退款`);
    if (!body.comparison) continue;
    const current = await records({ from: body.comparison.current.from, to: body.comparison.current.to }, group.filter);
    assert.equal(current.totals.expense, group.comparisonCurrent, `${context}本期同期下鑽淨額不符`);
    const previous = await records({ from: body.comparison.previous.from, to: body.comparison.previous.to }, group.filter);
    assert.equal(previous.totals.expense, group.comparisonPrevious, `${context}上期同期下鑽淨額不符`);
  }
});

// `花費去向的占比可用狀態為分類 {是否}、商家 {是否}、項目 {是否}`
Then(/^花費去向的占比可用狀態為分類 (是|否)、商家 (是|否)、項目 (是|否)$/, function (this: LedgerWorld, category: string, merchant: string, title: string) {
  const body = spendingOf(this);
  assert.deepEqual(body.shareAvailable, { category: yesNo(category), merchant: yesNo(merchant), title: yesNo(title) }, "shareAvailable 不符");
  for (const [mode, groups] of Object.entries(body.groups) as [Mode, Group[]][]) {
    if (body.shareAvailable[mode]) continue;
    for (const group of groups) assert.equal(group.share, null, `${mode}「${group.label}」占比不可用時應為 null`);
  }
});

// `花費去向只包含 {模式清單} 彙總`
Then(/^花費去向只包含(.+)彙總$/, function (this: LedgerWorld, listText: string) {
  const body = spendingOf(this);
  const expected = listText.split(/[、,]/).map((text) => MODES[text.trim()]).filter(Boolean).sort();
  assert.ok(expected.length > 0, `無法解析模式清單：${listText}`);
  assert.deepEqual(Object.keys(body.groups).sort(), expected, "回應的分組模式不符");
  assert.deepEqual(Object.keys(body.shareAvailable).sort(), expected, "shareAvailable 的模式不符");
});

// ── Then：所有紀錄 ────────────────────────────────────────────────────

// `搜尋結果的分項筆數為消費 {筆數}、收入 {筆數}、退款 {筆數}、往來 {筆數}`
// counts 各項與 count 一致；結果只有一頁時，再以本頁列逐類計數核對。
Then(
  "搜尋結果的分項筆數為消費 {int}、收入 {int}、退款 {int}、往來 {int}",
  function (this: LedgerWorld, expense: number, income: number, refund: number, debt: number) {
    const response = this.lastResponse;
    assert.ok(response, "尚未搜尋紀錄");
    assert.equal(response.status, 200, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);
    assert.deepEqual(response.body.counts, { expense, income, refund, debt }, "搜尋結果 counts 不符");
    assert.equal(response.body.count, expense + income + refund + debt, "count 應等於 counts 四項之和");
    if (response.body.nextCursor === null) {
      const items = response.body.items as ApiPayload[];
      const tally = (type: string) => items.filter((item) => item.recordType === type).length;
      assert.deepEqual({ expense: tally("expense"), income: tally("income"), refund: tally("refund"), debt: tally("debt") }, { expense, income, refund, debt }, "單頁結果的列數與 counts 不符");
    }
  },
);

// `逐頁讀完搜尋結果共 {筆數} 列，每列只出現一次`
// 以同一組條件跟著 nextCursor 讀到最後一頁；每頁 count／counts／totals 都與第一頁相同。
Then("逐頁讀完搜尋結果共 {int} 列，每列只出現一次", async function (this: LedgerWorld, expected: number) {
  const user = await this.user();
  const first = this.lastResponse;
  assert.ok(first && first.status === 200, `第一頁應成功：${JSON.stringify(first?.body)}`);
  const base = new URL(String(this.memo.lastRecordsUrl ?? ""), "http://x").searchParams;
  const seen = new Set<string>();
  let page = first.body as ApiPayload;
  for (let guard = 0; guard < 20; guard++) {
    for (const item of page.items as ApiPayload[]) {
      const id = item.transaction?.transactionId ?? item.refund?.refundId ?? item.debt?.debtId;
      assert.ok(id && !seen.has(id), `第 ${guard + 1} 頁出現重複或缺識別的列：${JSON.stringify(item)}`);
      seen.add(id);
    }
    assert.equal(page.count, first.body.count, "續頁的 count 應與第一頁相同");
    assert.deepEqual(page.counts, first.body.counts, "續頁的 counts 應與第一頁相同");
    assert.deepEqual(page.totals, first.body.totals, "續頁的 totals 應與第一頁相同");
    if (!page.nextCursor) break;
    const params = new URLSearchParams(base);
    params.set("cursor", page.nextCursor);
    const next = await apiRequest("GET", `/records?${params}`, { cookie: user.cookie });
    assert.equal(next.status, 200, `續頁查詢失敗：${JSON.stringify(next.body)}`);
    page = next.body;
  }
  assert.equal(seen.size, expected, "逐頁讀完的列數不符");
  assert.equal(first.body.count, expected, "count 應等於逐頁讀完的列數");
  this.memo.firstCursor = first.body.nextCursor;
});

// `以第一頁的續頁游標改查商家 "{商家}" 時被拒絕`
Then("以第一頁的續頁游標改查商家 {string} 時被拒絕", async function (this: LedgerWorld, merchant: string) {
  const user = await this.user();
  const cursor = this.memo.firstCursor;
  assert.ok(typeof cursor === "string", "第一頁沒有續頁游標");
  const params = new URL(String(this.memo.lastRecordsUrl ?? ""), "http://x").searchParams;
  params.set("merchant", merchant);
  params.set("cursor", cursor);
  const response = await apiRequest("GET", `/records?${params}`, { cookie: user.cookie });
  assert.equal(response.status, 422, `換條件沿用游標應被拒絕：${JSON.stringify(response.body)}`);
  assert.equal(response.body?.error?.code, "FILTER_INVALID", "錯誤碼應為 FILTER_INVALID");
});

// `分析回應的今天為 {日期}`：既有 GET /analysis 帶伺服器台北今天（N01 趨勢模式判定未結束月份）。
Then("分析回應的今天為 {date}", function (this: LedgerWorld, date: string) {
  const response = this.lastResponse;
  assert.ok(response && response.status === 200, `分析應成功：${JSON.stringify(response?.body)}`);
  assert.equal(response.body.asOf, date, "GET /analysis 的 asOf 不符");
});

// `總覽的本月支出等於 {月份}花費去向的整月淨額 {淨額}`
Then("總覽的本月支出等於 {month}花費去向的整月淨額 {amount}", async function (this: LedgerWorld, month: string, expense: number) {
  const response = this.lastResponse;
  assert.ok(response && response.status === 200, `總覽應成功：${JSON.stringify(response?.body)}`);
  assert.equal(response.body.totals.expense, expense, "總覽本月支出不符");
  const user = await this.user();
  const spending = await apiRequest("GET", "/analysis/month", { cookie: user.cookie, query: { month } });
  assert.equal(spending.status, 200, `查看 ${month} 花費去向失敗（${spending.status}）：${JSON.stringify(spending.body)}`);
  assert.equal(spending.body.totals.expense, expense, "花費去向整月淨額應等於總覽本月支出");
});
