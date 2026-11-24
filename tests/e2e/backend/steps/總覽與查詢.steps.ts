// 權威 DSL：specs/truth/features/backend/總覽與查詢/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { Given, Then, When, type DataTable } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import type { LedgerWorld } from "../support/world";
import { buildCsv } from "../../shared/files/csv";
import { ensureCategory, ensureCounterparty, ensurePaymentSource } from "../../shared/reference-data";
import { decodeEscapes, parseAmount, parseDate, parseList } from "../../shared/parse";
import { query } from "../../shared/db";
import { readAllRecordPages } from "../../shared/records-pages";
import { signIn } from "../../shared/users";
import { baseUrl } from "../support/server";
import { changedTables, takeSnapshot } from "../support/snapshot";
import type { ApiPayload } from "../support/api-client";

// T242 `總覽的最近交易依序為 {項目清單}`
// 比對 API 顯示順序與依帳本日期排序的資料庫權威清單。
Then(/^總覽的最近交易依序為 (.+)$/, async function (this: LedgerWorld, listText: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取總覽");
  assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);

  const expected = parseList(listText);
  assert.ok(expected.length > 0, "最近交易清單不可為空");
  const apiRows = response.body?.recentTransactions;
  assert.ok(Array.isArray(apiRows), "總覽回應缺少 recentTransactions 清單");
  const apiTitles = apiRows.map((row: { title?: unknown }) => row.title);
  assert.deepEqual(apiTitles, expected, "總覽最近交易項目或順序不符");

  const user = await this.user();
  const stored = await query<{ title: string }>(
    `SELECT title FROM transactions
      WHERE ledger_id = $1
      ORDER BY transaction_date DESC, created_at DESC, transaction_id DESC
      LIMIT 5`,
    [user.ledgerId],
  );
  const storedTitles = stored.map((row) => row.title);
  assert.deepEqual(apiTitles, storedTitles, "總覽最近交易與資料庫依日期排序的權威清單不符");
});

// T250 `分析的退款影響如下：`
// 比對分析各月分類分布中退款大於零的列，並以 refunds 與原交易分類重算權威金額。
Then("分析的退款影響如下：", async function (this: LedgerWorld, table: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取分析");
  assert.equal(response.status, 200, `分析查詢應成功：${JSON.stringify(response.body)}`);
  const expected = table.hashes().map((row) => {
    const monthMatch = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(row["月份"]?.trim() ?? "");
    assert.ok(monthMatch, `退款月份格式錯誤：${row["月份"]}`);
    const category = row["分類"]?.trim();
    assert.ok(category, "退款分類必填");
    return { month: `${monthMatch[1]}-${monthMatch[2]!.padStart(2, "0")}`, category, refunds: parseAmount(row["退款"] ?? "") };
  });
  const monthly = response.body?.monthly as Array<{ month: string }> | undefined;
  assert.ok(Array.isArray(monthly), "分析回應缺少 monthly 清單");
  const actual = monthly.flatMap((month: ApiPayload) => {
    const byCategory = month.byCategory;
    assert.ok(Array.isArray(byCategory), `${month.month} 分析結果缺少 byCategory 清單`);
    return byCategory
      .filter((row: ApiPayload) => Number(row.refunds) > 0)
      .map((row: ApiPayload) => ({ month: month.month, category: row.category, refunds: row.refunds }));
  });
  const sortRows = (rows: Array<{ month: string; category: string; refunds: number }>) =>
    [...rows].sort((left, right) => left.month.localeCompare(right.month) || left.category.localeCompare(right.category));
  assert.deepEqual(sortRows(actual), sortRows(expected), "分析各月分類退款影響或列數不符");

  const user = await this.user();
  const stored = await query<{ month: string; category: string; refunds: number }>(
    `SELECT to_char(r.refund_date, 'YYYY-MM') AS month, c.name AS category, SUM(r.self_amount)::int AS refunds
       FROM refunds r
       JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id
       JOIN categories c ON c.ledger_id = t.ledger_id AND c.category_id = t.category_id
      WHERE r.ledger_id = $1 AND to_char(r.refund_date, 'YYYY-MM') = ANY($2::text[])
      GROUP BY to_char(r.refund_date, 'YYYY-MM'), c.name
     HAVING SUM(r.self_amount) > 0
      ORDER BY month, category`,
    [user.ledgerId, monthly.map((month: { month: string }) => month.month)],
  );
  assert.deepEqual(sortRows(actual), sortRows(stored), "分析退款影響與 refunds 資料庫權威列不符");
});

// T251 `分析的 {月份}分類分布包含 "{分類}" {金額}`
// 比對該月分類分布金額，並以分類交易及該月退款重算資料庫權威金額。
Then(
  /^分析的 (\d{4} 年 \d{1,2} 月)分類分布包含 "(.+)" (\d+)$/,
  async function (this: LedgerWorld, monthText: string, category: string, amountText: string) {
    const response = this.lastResponse;
    assert.ok(response, "尚未讀取分析");
    assert.equal(response.status, 200, `分析查詢應成功：${JSON.stringify(response.body)}`);
    const monthMatch = /^(?:(\d{4}) 年 (\d{1,2}) 月|(\d{4})-(\d{2}))$/.exec(monthText);
    assert.ok(monthMatch, `分析月份格式錯誤：${monthText}`);
    const month = monthMatch[3] ? `${monthMatch[3]}-${monthMatch[4]}` : `${monthMatch[1]}-${monthMatch[2]!.padStart(2, "0")}`;
    const expectedAmount = Number(amountText);
    const monthly = response.body?.monthly as ApiPayload[] | undefined;
    assert.ok(Array.isArray(monthly), "分析回應缺少 monthly 清單");
    const monthResult = monthly.find((row) => row.month === month);
    assert.ok(monthResult, `分析結果缺少 ${month} 的月份統計`);
    const byCategory = monthResult.byCategory;
    assert.ok(Array.isArray(byCategory), `${month} 分析結果缺少 byCategory 清單`);
    const categoryResult = byCategory.find((row: ApiPayload) => row.category === category);
    assert.ok(categoryResult, `${month} 分析分類分布缺少「${category}」`);
    assert.equal(Number(categoryResult.amount), expectedAmount, `${month}「${category}」分類金額不符`);

    const user = await this.user();
    const [stored] = await query<{ amount: number; refunds: number }>(
      `SELECT
         COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                    JOIN categories c ON c.ledger_id = t.ledger_id AND c.category_id = t.category_id
                   WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
                     AND c.name = $3 AND t.kind IN ('expense', 'split_payment', 'paid_by_other')), 0) AS amount,
         COALESCE((SELECT SUM(r.self_amount)::int FROM refunds r
                    JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id
                    JOIN categories c ON c.ledger_id = t.ledger_id AND c.category_id = t.category_id
                   WHERE r.ledger_id = $1 AND to_char(r.refund_date, 'YYYY-MM') = $2 AND c.name = $3), 0) AS refunds`,
      [user.ledgerId, month, category],
    );
    assert.ok(stored, `無法從資料庫重算 ${month}「${category}」分類金額`);
    assert.equal(Number(categoryResult.amount), Number(stored.amount), `${month}「${category}」分類金額與 transactions 權威總額不符`);
    if (categoryResult.refunds !== undefined) {
      assert.equal(Number(categoryResult.refunds), Number(stored.refunds), `${month}「${category}」退款與 refunds 權威總額不符`);
    }
  },
);

// T252 `分析的分布如下：`
// 對照分析回應的分類與付款來源分布，並以 transactions／refunds 重算權威淨支出。
Then("分析的分布如下：", async function (this: LedgerWorld, dataTable: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取分析");
  assert.equal(response.status, 200, `分析查詢應成功：${JSON.stringify(response.body)}`);
  const rows = dataTable.hashes().map((row) => {
    const dimension = row["維度"]?.trim();
    const item = row["項目"]?.trim();
    assert.ok(dimension === "分類" || dimension === "付款來源", `不支援的分析分布維度：「${dimension}」`);
    assert.ok(item, "分析分布項目必填");
    return { dimension, item, amount: parseAmount(row["金額"] ?? "") };
  });
  assert.ok(rows.length > 0, "分析分布表至少要有一列");

  const range = response.body?.range;
  assert.ok(range && typeof range.fromMonth === "string" && typeof range.toMonth === "string", "分析回應缺少統計範圍");
  const byCategory = response.body?.byCategory;
  const byPaymentSource = response.body?.byPaymentSource;
  assert.ok(Array.isArray(byCategory), "分析回應缺少 byCategory 清單");
  assert.ok(Array.isArray(byPaymentSource), "分析回應缺少 byPaymentSource 清單");
  const actual = [
    ...byCategory.map((entry: ApiPayload) => ({ dimension: "分類", item: entry.label, amount: Number(entry.expense) })),
    ...byPaymentSource.map((entry: ApiPayload) => ({ dimension: "付款來源", item: entry.label, amount: Number(entry.expense) })),
  ];
  const sortRows = (values: Array<{ dimension: string; item: string; amount: number }>) =>
    [...values].sort((left, right) => left.dimension.localeCompare(right.dimension) || left.item.localeCompare(right.item));
  assert.deepEqual(sortRows(actual), sortRows(rows), "分析分類或付款來源分布與 DataTable 不符");

  const user = await this.user();
  const stored = await query<{ dimension: string; item: string; amount: number }>(
    `WITH transaction_groups AS (
       SELECT '分類'::text AS dimension, COALESCE(pc.name, c.name) AS item,
              SUM(t.amount)::int AS gross_expense, COALESCE(c.parent_category_id, t.category_id) AS group_id
         FROM transactions t
         JOIN categories c ON c.ledger_id = t.ledger_id AND c.category_id = t.category_id
         LEFT JOIN categories pc ON pc.ledger_id = c.ledger_id AND pc.category_id = c.parent_category_id
        WHERE t.ledger_id = $1
          AND t.transaction_date >= ($2 || '-01')::date
          AND t.transaction_date < (($3 || '-01')::date + INTERVAL '1 month')
          AND t.kind IN ('expense', 'split_payment', 'paid_by_other')
        GROUP BY COALESCE(pc.name, c.name), COALESCE(c.parent_category_id, t.category_id)
       UNION ALL
       SELECT '付款來源'::text AS dimension, COALESCE(ps.name, '未指定') AS item,
              SUM(t.amount)::int AS gross_expense, t.payment_source_id AS group_id
         FROM transactions t
         LEFT JOIN payment_sources ps ON ps.ledger_id = t.ledger_id AND ps.payment_source_id = t.payment_source_id
        WHERE t.ledger_id = $1
          AND t.transaction_date >= ($2 || '-01')::date
          AND t.transaction_date < (($3 || '-01')::date + INTERVAL '1 month')
          AND t.kind IN ('expense', 'split_payment', 'paid_by_other')
        GROUP BY ps.name, t.payment_source_id
     ), refund_groups AS (
       SELECT '分類'::text AS dimension, COALESCE(pc.name, c.name) AS item, SUM(r.self_amount)::int AS refunds, COALESCE(c.parent_category_id, c.category_id) AS group_id
         FROM refunds r
         JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id
         JOIN categories c ON c.ledger_id = t.ledger_id AND c.category_id = t.category_id
         LEFT JOIN categories pc ON pc.ledger_id = c.ledger_id AND pc.category_id = c.parent_category_id
        WHERE r.ledger_id = $1
          AND r.refund_date >= ($2 || '-01')::date
          AND r.refund_date < (($3 || '-01')::date + INTERVAL '1 month')
        GROUP BY COALESCE(pc.name, c.name), COALESCE(c.parent_category_id, c.category_id)
       UNION ALL
       SELECT '付款來源'::text AS dimension, COALESCE(ps.name, '未指定') AS item,
              SUM(r.self_amount)::int AS refunds, t.payment_source_id AS group_id
         FROM refunds r
         JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id
         LEFT JOIN payment_sources ps ON ps.ledger_id = t.ledger_id AND ps.payment_source_id = t.payment_source_id
        WHERE r.ledger_id = $1
          AND r.refund_date >= ($2 || '-01')::date
          AND r.refund_date < (($3 || '-01')::date + INTERVAL '1 month')
        GROUP BY ps.name, t.payment_source_id
     )
     SELECT tg.dimension, tg.item,
            (tg.gross_expense - COALESCE(rg.refunds, 0))::int AS amount
       FROM transaction_groups tg
       LEFT JOIN refund_groups rg ON rg.dimension = tg.dimension AND rg.group_id IS NOT DISTINCT FROM tg.group_id
      ORDER BY tg.dimension, tg.item`,
    [user.ledgerId, range.fromMonth, range.toMonth],
  );
  assert.deepEqual(sortRows(actual), sortRows(stored), "分析分類或付款來源分布與資料庫權威總額不符");
});

// T245 / T004 `搜尋結果只列出 {項目清單}`
// 結果列恰為清單項目、沒有其他列：收支列（income／expense）比對 transaction.title；
// 退款列寫作 `"退款・{原消費項目}"`，比對 recordType = refund 且 refund.transactionTitle 為原消費項目。
// 另確認清單中的收支與退款確實存在於目前帳本的權威資料。
const REFUND_LABEL_PREFIX = "退款・";

Then(/^搜尋結果只列出 (.+)$/, async function (this: LedgerWorld, listText: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚未搜尋紀錄");
  assert.equal(response.status, 200, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);

  const expected = parseList(listText);
  assert.ok(expected.length > 0, "搜尋結果清單不可為空");
  const items = response.body?.items;
  assert.ok(Array.isArray(items), "搜尋回應缺少 items 清單");
  const actualLabels = items.map((item: ApiPayload) => {
    if (item.recordType === "refund") {
      const title = item.refund?.transactionTitle;
      return typeof title === "string" ? `${REFUND_LABEL_PREFIX}${title}` : undefined;
    }
    if (item.recordType === "income" || item.recordType === "expense") {
      const title = item.transaction?.title;
      return typeof title === "string" ? title : undefined;
    }
    return undefined;
  });
  assert.ok(
    actualLabels.every((label: unknown) => typeof label === "string"),
    `搜尋結果含收支與退款以外的列，或缺少項目名稱：${JSON.stringify(items)}`,
  );
  assert.deepEqual([...actualLabels].sort(), [...expected].sort(), "搜尋結果項目或數量不符");

  const expectedRefundTitles = [
    ...new Set(
      expected
        .filter((label) => label.startsWith(REFUND_LABEL_PREFIX))
        .map((label) => label.slice(REFUND_LABEL_PREFIX.length)),
    ),
  ];
  const expectedTransactionTitles = expected.filter((label) => !label.startsWith(REFUND_LABEL_PREFIX));

  const user = await this.user();
  if (expectedTransactionTitles.length > 0) {
    const stored = await query<{ title: string }>(
      `SELECT title FROM transactions
        WHERE ledger_id = $1 AND title = ANY($2::text[])`,
      [user.ledgerId, expectedTransactionTitles],
    );
    assert.deepEqual(
      [...stored.map((row) => row.title)].sort(),
      [...expectedTransactionTitles].sort(),
      "搜尋結果收支項目與目前帳本的資料庫權威清單不符",
    );
  }
  if (expectedRefundTitles.length > 0) {
    const storedRefunds = await query<{ title: string }>(
      `SELECT DISTINCT t.title
         FROM refunds r
         JOIN transactions t ON t.transaction_id = r.transaction_id
        WHERE r.ledger_id = $1 AND t.title = ANY($2::text[])`,
      [user.ledgerId, expectedRefundTitles],
    );
    assert.deepEqual(
      [...storedRefunds.map((row) => row.title)].sort(),
      [...expectedRefundTitles].sort(),
      "搜尋結果退款列在目前帳本的資料庫中找不到對應原消費的退款",
    );
  }
});

// T247 `搜尋結果為沒有符合條件的紀錄`
// 確認搜尋成功回傳空列表，並以 count=0 標示無結果；空結果不得留下收支合計。
Then("搜尋結果為沒有符合條件的紀錄", async function (this: LedgerWorld) {
  const response = this.lastResponse;
  assert.ok(response, "尚未搜尋紀錄");
  assert.ok(response.status >= 200 && response.status < 300, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);
  const items = response.body?.items;
  assert.ok(Array.isArray(items), "搜尋回應缺少 items 清單");
  assert.equal(items.length, 0, "符合條件的紀錄應為空");
  assert.equal(response.body?.count, 0, "搜尋回應 count 應為 0 以標示無結果");

  const totals = response.body?.totals;
  if (totals !== undefined) {
    for (const key of ["expense", "income", "refunds", "net"] as const) {
      if (totals[key] !== undefined) assert.equal(totals[key], 0, `無結果時 totals.${key} 應為 0`);
    }
  }
});

// T008 `搜尋結果沒有每日收支`
// 確認 GET /records 成功，且回應帶有 days 欄位、值為 null（契約中 days 為必填、可為 null）。
Then("搜尋結果沒有每日收支", async function (this: LedgerWorld) {
  const response = this.lastResponse;
  assert.ok(response, "尚未搜尋紀錄");
  assert.ok(response.status >= 200 && response.status < 300, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);
  const body = response.body;
  assert.ok(body && typeof body === "object", "搜尋回應缺少內容");
  assert.ok(Object.hasOwn(body, "days"), "搜尋回應缺少 days 欄位");
  assert.equal(body.days, null, `搜尋結果不應有每日收支：${JSON.stringify(body.days)}`);
});

// 002-calendar-view T006 `搜尋結果的退款 "{項目}" 為 {日期} 的 {金額}，連到原消費`
// 確認 GET /records 的 items 有一筆退款列，其退款日期、自己分攤金額與原消費連結一致，並以 refunds 權威列核對指向原消費。
Then(
  "搜尋結果的退款 {string} 為 {date} 的 {amount}，連到原消費",
  async function (this: LedgerWorld, title: string, refundDate: string, selfAmount: number) {
    const response = this.lastResponse;
    assert.ok(response, "尚未搜尋紀錄");
    assert.ok(response.status >= 200 && response.status < 300, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);

    const transaction = this.transactions[title];
    assert.ok(transaction, `尚未建立原消費「${title}」`);

    const items = response.body?.items;
    assert.ok(Array.isArray(items), "搜尋回應缺少 items 清單");
    type RefundItem = {
      recordType?: unknown;
      refund?: {
        refundId?: unknown;
        refundDate?: unknown;
        selfAmount?: unknown;
        transactionId?: unknown;
        transactionTitle?: unknown;
      } | null;
    };
    const refundRows = (items as RefundItem[]).filter((item) => item.recordType === "refund");
    const matched = refundRows.filter(
      (item) =>
        item.refund?.refundDate === refundDate &&
        item.refund?.selfAmount === selfAmount &&
        item.refund?.transactionId === transaction.id &&
        item.refund?.transactionTitle === title,
    );
    assert.equal(
      matched.length,
      1,
      `搜尋結果應恰有一筆「${title}」${refundDate} ${selfAmount} 且連到原消費的退款列：${JSON.stringify(refundRows)}`,
    );
    const refundId = matched[0].refund?.refundId;
    assert.ok(typeof refundId === "string" && refundId.length > 0, "退款列缺少 refundId");

    const user = await this.user();
    const stored = await query<{ transaction_id: string; refund_date: string; self_amount: number }>(
      `SELECT transaction_id::text AS transaction_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, self_amount
         FROM refunds
        WHERE ledger_id = $1 AND refund_id = $2::uuid`,
      [user.ledgerId, refundId],
    );
    assert.equal(stored.length, 1, `refunds 權威資料缺少退款 ${refundId}`);
    assert.deepEqual(
      stored[0],
      { transaction_id: transaction.id, refund_date: refundDate, self_amount: selfAmount },
      "退款列與 refunds 權威資料不符或未指向原消費",
    );
  },
);

// 002-calendar-view T007 `搜尋結果的每日收支如下：`
// 比對 days 與表格逐列相同（依日期遞增、列數相同），各日加總等於 totals；
// 再以結果中的收支列（transactions 個人金額，依 transaction_date）減結果中的退款列（refunds.self_amount，依 refund_date）逐日重算，往來本金不計入。
Then("搜尋結果的每日收支如下：", async function (this: LedgerWorld, dataTable: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未搜尋紀錄");
  assert.equal(response.status, 200, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);

  const expected = dataTable.hashes().map((row) => ({
    date: parseDate(row["日期"] ?? ""),
    expense: parseAmount(row["支出"] ?? ""),
    income: parseAmount(row["收入"] ?? ""),
  }));
  assert.ok(expected.length > 0, "每日收支表至少要有一列");

  const days = response.body?.days;
  assert.ok(Array.isArray(days), `搜尋回應的 days 應為陣列：${JSON.stringify(days)}`);
  const actual = days.map((day: ApiPayload) => ({ date: day.date, expense: day.expense, income: day.income }));
  for (let index = 1; index < actual.length; index += 1) {
    assert.ok(actual[index - 1]!.date < actual[index]!.date, `days 應依日期遞增且不重複：${JSON.stringify(actual)}`);
  }
  assert.deepEqual(actual, expected, "每日收支與表格不符（表格未列的日期不應出現）");

  const totals = response.body?.totals;
  assert.ok(totals && typeof totals === "object", "搜尋回應缺少 totals");
  const sum = (key: "expense" | "income") => actual.reduce((total: number, day: { expense: number; income: number }) => total + day[key], 0);
  assert.equal(sum("expense"), totals.expense, "每日支出加總應等於 totals.expense");
  assert.equal(sum("income"), totals.income, "每日收入加總應等於 totals.income");

  // 權威重算以本次查詢的完整結果集為準（相同條件），因此結果必須沒有下一頁。
  const items = response.body?.items;
  assert.ok(Array.isArray(items), "搜尋回應缺少 items 清單");
  assert.equal(response.body?.nextCursor ?? null, null, "每日收支權威重算需要完整結果集，搜尋結果不應有下一頁");
  assert.equal(response.body?.count, items.length, "每日收支權威重算需要完整結果集，count 應等於 items 筆數");
  const transactionIds = items
    .filter((item: ApiPayload) => item.recordType !== "debt" && item.recordType !== "refund")
    .map((item: ApiPayload) => item.transaction?.transactionId);
  const refundIds = items
    .filter((item: ApiPayload) => item.recordType === "refund")
    .map((item: ApiPayload) => item.refund?.refundId);
  assert.ok(transactionIds.every((id: unknown) => typeof id === "string"), "搜尋結果收支列缺少 transactionId");
  assert.ok(refundIds.every((id: unknown) => typeof id === "string"), "搜尋結果退款列缺少 refundId");

  const user = await this.user();
  const stored = await query<{ date: string; expense: number; income: number }>(
    `SELECT date, SUM(expense)::int AS expense, SUM(income)::int AS income
       FROM (
         SELECT to_char(transaction_date, 'YYYY-MM-DD') AS date,
                CASE WHEN kind IN ('expense', 'split_payment', 'paid_by_other') THEN amount ELSE 0 END AS expense,
                CASE WHEN kind = 'income' THEN amount ELSE 0 END AS income
           FROM transactions
          WHERE ledger_id = $1 AND transaction_id = ANY($2::uuid[])
         UNION ALL
         SELECT to_char(refund_date, 'YYYY-MM-DD') AS date, -self_amount AS expense, 0 AS income
           FROM refunds
          WHERE ledger_id = $1 AND refund_id = ANY($3::uuid[])
       ) rows
      GROUP BY date
      ORDER BY date`,
    [user.ledgerId, transactionIds, refundIds],
  );
  const storedIds = await query<{ transactions: number; refunds: number }>(
    `SELECT (SELECT count(*)::int FROM transactions WHERE ledger_id = $1 AND transaction_id = ANY($2::uuid[])) AS transactions,
            (SELECT count(*)::int FROM refunds WHERE ledger_id = $1 AND refund_id = ANY($3::uuid[])) AS refunds`,
    [user.ledgerId, transactionIds, refundIds],
  );
  assert.deepEqual(
    storedIds[0],
    { transactions: new Set(transactionIds).size, refunds: new Set(refundIds).size },
    "搜尋結果的收支列或退款列在目前帳本找不到權威資料",
  );

  // 金額皆為 0 的日期有無列出不影響口徑，逐日比對時缺列視為 0。
  const byDate = (rows: Array<{ date: string; expense: number; income: number }>) =>
    new Map(rows.map((row) => [row.date, { expense: Number(row.expense), income: Number(row.income) }]));
  const apiDays = byDate(actual);
  const storedDays = byDate(stored);
  for (const date of new Set([...apiDays.keys(), ...storedDays.keys()])) {
    assert.deepEqual(
      apiDays.get(date) ?? { expense: 0, income: 0 },
      storedDays.get(date) ?? { expense: 0, income: 0 },
      `${date} 的每日收支與 transactions／refunds 逐日重算不符`,
    );
  }
});

// T248 `分析的統計範圍為 {起月}至 {迄月}`
// 確認分析回應保留含首尾月份的範圍中繼資料，並提供統計口徑說明。
Then(
  "分析的統計範圍為 {month}至 {month}",
  async function (this: LedgerWorld, fromMonth: string, toMonth: string) {
    const response = this.lastResponse;
    assert.ok(response, "尚未讀取分析");
    assert.equal(response.status, 200, `分析查詢應成功：${JSON.stringify(response.body)}`);

    const range = response.body?.range;
    assert.ok(range && typeof range === "object", "分析回應缺少 range 統計範圍");
    assert.deepEqual(
      { fromMonth: range.fromMonth, toMonth: range.toMonth },
      { fromMonth, toMonth },
      "分析統計範圍起訖月份不符（範圍含首尾月份）",
    );
    assert.ok(
      typeof range.description === "string" && range.description.trim().length > 0,
      "分析回應缺少統計範圍說明",
    );
  },
);

// T249 `分析的月份比較如下：`
// 比對各月分析金額與 DataTable，並以 transactions 的月份／分類彙總核對支出、收入及最高支出分類。
Then("分析的月份比較如下：", async function (this: LedgerWorld, dataTable: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取分析");
  assert.equal(response.status, 200, `分析查詢應成功：${JSON.stringify(response.body)}`);
  const rows = dataTable.hashes();
  assert.ok(rows.length > 0, "月份比較表至少要有一列");
  const monthly = response.body?.monthly as Array<Record<string, unknown>> | undefined;
  assert.ok(Array.isArray(monthly), "分析回應缺少 monthly 清單");
  assert.equal(monthly.length, rows.length, "分析月份列數與月份比較表不符");

  const user = await this.user();
  for (const row of rows) {
    const monthLabel = row["月份"]?.trim();
    const monthMatch = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(monthLabel ?? "");
    assert.ok(monthMatch, `月份格式錯誤：${monthLabel}`);
    const month = `${monthMatch[1]}-${monthMatch[2]!.padStart(2, "0")}`;
    const expectedExpense = parseAmount(row["支出"] ?? "");
    const expectedIncome = parseAmount(row["收入"] ?? "");
    const expectedCategory = row["最高支出分類"]?.trim();
    assert.ok(month && expectedCategory, `月份與最高支出分類皆必填：${JSON.stringify(row)}`);
    const item: Record<string, unknown> | undefined = monthly.find((entry) => entry.month === month);
    assert.ok(item, `分析結果缺少 ${month} 的月份統計`);
    assert.deepEqual(
      { expense: item.expense, income: item.income },
      { expense: expectedExpense, income: expectedIncome },
      `${month} 分析支出或收入與比較表不符`,
    );

    const [totals] = await query<{ expense: number; income: number }>(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE kind IN ('expense', 'split_payment', 'paid_by_other')), 0)::int AS expense,
         COALESCE(SUM(amount) FILTER (WHERE kind = 'income'), 0)::int AS income
       FROM transactions
       WHERE ledger_id = $1 AND to_char(transaction_date, 'YYYY-MM') = $2`,
      [user.ledgerId, month],
    );
    assert.deepEqual(totals, { expense: expectedExpense, income: expectedIncome }, `${month} 月份金額與資料庫權威收支不符`);

    const [top] = await query<{ category: string | null }>(
      `SELECT c.name AS category
         FROM transactions t
         LEFT JOIN categories c ON c.ledger_id = t.ledger_id AND c.category_id = t.category_id
        WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
          AND t.kind IN ('expense', 'split_payment', 'paid_by_other')
        GROUP BY c.name
        ORDER BY SUM(t.amount) DESC, c.name ASC
        LIMIT 1`,
      [user.ledgerId, month],
    );
    assert.equal(top?.category ?? "—", expectedCategory, `${month} 最高支出分類與資料庫權威分類不符`);
  }
});

// T246 `搜尋結果的合計為支出 {支出}、收入 {收入}`
// 驗證搜尋回應合計；權威重算 = 完整結果中收支列的個人金額（transactions.amount）
// 減去完整結果中退款列的 refunds.self_amount，收入只加總收入列；往來本金不計入。
// totals 按完整條件計算，結果超過一頁時以同一組條件從第一頁讀到最後一頁再重算，不只看目前頁。
Then(
  /^搜尋結果的合計為支出 (-?[\d,]+)、收入 ([\d,]+)$/,
  async function (this: LedgerWorld, expenseText: string, incomeText: string) {
    const response = this.lastResponse;
    assert.ok(response, "尚未搜尋紀錄");
    assert.equal(response.status, 200, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);
    const expectedExpense = parseAmount(expenseText);
    const expectedIncome = parseAmount(incomeText);
    const totals = response.body?.totals;
    assert.ok(totals && typeof totals === "object", "搜尋回應缺少 totals");
    assert.equal(totals.expense, expectedExpense, "搜尋結果支出合計不符");
    assert.equal(totals.income, expectedIncome, "搜尋結果收入合計不符");

    const pageItems = response.body?.items;
    assert.ok(Array.isArray(pageItems), "搜尋回應缺少 items 清單");
    const items = await allSearchResultItems(this, response);
    const transactionIds: unknown[] = [];
    const refundIds: unknown[] = [];
    for (const item of items as ApiPayload[]) {
      switch (item.recordType) {
        case "income":
        case "expense":
          transactionIds.push(item.transaction?.transactionId);
          break;
        case "refund":
          refundIds.push(item.refund?.refundId);
          break;
        case "debt":
          break;
        default:
          assert.fail(`搜尋結果含不支援的紀錄類型：${JSON.stringify(item.recordType)}`);
      }
    }
    assert.ok(transactionIds.every((id) => typeof id === "string"), "搜尋結果收支列缺少 transactionId");
    assert.ok(refundIds.every((id) => typeof id === "string"), "搜尋結果退款列缺少 refundId");
    assert.equal(new Set(transactionIds).size, transactionIds.length, "搜尋結果含重複收支識別");
    assert.equal(new Set(refundIds).size, refundIds.length, "搜尋結果含重複退款識別");
    const allIds = new Set([...transactionIds, ...refundIds]);
    for (const item of pageItems as ApiPayload[]) {
      const id = item.transaction?.transactionId ?? item.refund?.refundId;
      if (id !== undefined) assert.ok(allIds.has(id), `目前頁的紀錄 ${String(id)} 不在完整結果中`);
    }

    const user = await this.user();
    const [storedTotals] = await query<{ gross_expense: number; income: number; refunds: number }>(
      `SELECT
         COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                    WHERE t.ledger_id = $1 AND t.transaction_id = ANY($2::uuid[])
                      AND t.kind IN ('expense', 'split_payment', 'paid_by_other')), 0) AS gross_expense,
         COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                    WHERE t.ledger_id = $1 AND t.transaction_id = ANY($2::uuid[])
                      AND t.kind = 'income'), 0) AS income,
         COALESCE((SELECT SUM(r.self_amount)::int FROM refunds r
                    WHERE r.ledger_id = $1 AND r.refund_id = ANY($3::uuid[])), 0) AS refunds`,
      [user.ledgerId, transactionIds, refundIds],
    );
    assert.ok(storedTotals, "無法從資料庫重算搜尋結果合計");
    assert.deepEqual(
      { expense: Number(storedTotals.gross_expense) - Number(storedTotals.refunds), income: Number(storedTotals.income) },
      { expense: expectedExpense, income: expectedIncome },
      "搜尋結果合計與結果中收支列個人金額減退款列 self_amount 的資料庫權威總額不符",
    );
  },
);
// 取得一次搜尋的完整結果：單頁（nextCursor 為 null 且不是續頁查詢）直接用 items；
// 否則依該次查詢記下的條件與身分從第一頁讀完。查詢條件不明時直接失敗，不退回只用目前頁。
async function allSearchResultItems(world: LedgerWorld, response: { status: number; body: ApiPayload }): Promise<ApiPayload[]> {
  const recorded = world.memo.lastRecordsQuery as { path: string; cookie: string; response: unknown } | undefined;
  const source = recorded?.response === response ? recorded : undefined;
  const params = source ? new URL(source.path, "http://x").searchParams : undefined;
  const partial = response.body.nextCursor != null || (params?.has("cursor") ?? false);
  if (!partial) return response.body.items as ApiPayload[];
  assert.ok(source && params, "搜尋結果不只一頁，但找不到這次查詢的條件，無法讀完完整結果重算合計");
  return (await readAllRecordPages(params, (next) =>
    apiRequest("GET", `/records?${next}`, { cookie: source.cookie }),
  )) as ApiPayload[];
}

// T243 `總覽的 "{摘要}" 對應明細條件為月份 {月份}、類型 "{類型}"`
// 確認總覽摘要的 drill-down filter 指向指定月份與紀錄類型。
Then(
  /^總覽的 "(.+)" 對應明細條件為月份 (\d{4}-\d{2})、類型 "(.+)"$/,
  async function (this: LedgerWorld, summary: string, month: string, type: string) {
    const response = this.lastResponse;
    assert.ok(response, "尚未讀取總覽");
    assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);
    assert.match(month, /^\d{4}-(0[1-9]|1[0-2])$/, "明細條件月份格式應為 YYYY-MM");

    const drillDownKey: Record<string, string> = { "本月支出": "expense", "本月收入": "income" };
    const key = drillDownKey[summary];
    assert.ok(key, `不支援的總覽摘要「${summary}」`);
    const recordType: Record<string, string> = { "支出": "expense", "收入": "income", "往來": "debt" };
    assert.ok(recordType[type], `不支援的紀錄類型「${type}」`);
    const conditions = response.body?.drillDowns?.[key];
    assert.ok(conditions, `總覽回應缺少「${summary}」明細條件：${JSON.stringify(response.body?.drillDowns)}`);
    assert.deepEqual(
      { month: conditions.month, recordType: conditions.recordType },
      { month, recordType: recordType[type] },
      `總覽「${summary}」明細條件月份或紀錄類型不符`,
    );
  },
);

// T235 `總覽如下：`
// 對照 DataTable 與 GET /overview 回應，並以 transactions/refunds 重算所選月份的收支總額。
Then("總覽如下：", async function (this: LedgerWorld, dataTable: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取總覽");
  assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);

  const rows = dataTable.hashes();
  assert.ok(rows.length > 0, "總覽結果表至少要有一列");
  const expected = new Map<string, string>();
  const allowed = new Set(["所選月份", "是否為本月", "本月支出", "本月收入", "本月淨收支"]);
  for (const row of rows) {
    const item = row["項目"]?.trim();
    const value = row["值"]?.trim();
    assert.ok(item && value, `總覽項目與值皆必填：${JSON.stringify(row)}`);
    assert.ok(allowed.has(item), `不支援的總覽項目「${item}」`);
    assert.ok(!expected.has(item), `總覽項目「${item}」不可重複`);
    expected.set(item, value);
  }

  const month = response.body?.month;
  assert.match(month, /^\d{4}-(0[1-9]|1[0-2])$/, "總覽回應月份格式應為 YYYY-MM");
  const user = await this.user();
  const [totals] = await query<{ expense: number; income: number; refunds: number }>(
    `SELECT
       COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                  WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
                    AND t.kind IN ('expense', 'split_payment', 'paid_by_other')), 0) AS expense,
       COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                  WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
                    AND t.kind = 'income'), 0) AS income,
       COALESCE((SELECT SUM(r.self_amount)::int FROM refunds r
                  WHERE r.ledger_id = $1 AND to_char(r.refund_date, 'YYYY-MM') = $2), 0) AS refunds`,
    [user.ledgerId, month],
  );
  assert.ok(totals, "無法從資料庫重算總覽金額");
  const authoritativeExpense = totals.expense - totals.refunds;
  const authoritativeNet = totals.income - authoritativeExpense;
  const actual = new Map<string, unknown>([
    ["所選月份", month],
    ["是否為本月", response.body.isCurrentMonth ? "是" : "否"],
    ["本月支出", response.body.totals?.expense],
    ["本月收入", response.body.totals?.income],
    ["本月淨收支", response.body.totals?.net],
  ]);
  const authoritative = new Map<string, unknown>([
    ["本月支出", authoritativeExpense],
    ["本月收入", totals.income],
    ["本月淨收支", authoritativeNet],
  ]);
  for (const [item, value] of expected) {
    if (item === "是否為本月") {
      assert.ok(value === "是" || value === "否", "是否為本月的值只能是「是」或「否」");
      assert.equal(actual.get(item), value, "總覽是否為本月不符");
    } else if (item === "所選月份") {
      assert.equal(actual.get(item), value, "總覽所選月份不符");
    } else {
      const amount = parseAmount(value);
      assert.equal(actual.get(item), amount, `總覽「${item}」API 回應不符`);
      assert.equal(actual.get(item), authoritative.get(item), `總覽「${item}」與資料庫權威狀態不符`);
    }
  }
  // Also ensure the response itself agrees with authoritative totals for all totals, even when a table omits a row.
  assert.equal(response.body.totals?.expense, authoritativeExpense, "總覽支出與資料庫權威狀態不符");
  assert.equal(response.body.totals?.income, totals.income, "總覽收入與資料庫權威狀態不符");
  assert.equal(response.body.totals?.net, authoritativeNet, "總覽淨收支與資料庫權威狀態不符");
});

// T237 `總覽的往來摘要為截至 {日期} 的待收回 {待收回}、待歸還 {待歸還}`
// 比對 overview debtSummary 與依指定日期從 debts、settlements、refund_allocations 重算的未結清餘額，並確認切換月份不影響摘要。
Then(
  "總覽的往來摘要為截至 {date} 的待收回 {amount}、待歸還 {amount}",
  async function (this: LedgerWorld, asOfText: string, expectedReceivable: number, expectedPayable: number) {
    const response = this.lastResponse;
    assert.ok(response, "尚未讀取總覽");
    assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);
    const asOf = parseDate(asOfText);
    const summary = response.body?.debtSummary;
    assert.ok(summary, `總覽回應缺少 debtSummary：${JSON.stringify(response.body)}`);
    assert.equal(parseDate(String(summary.asOf)), asOf, "總覽往來摘要基準日期不符");
    assert.deepEqual(
      { receivable: summary.receivableTotal, payable: summary.payableTotal },
      { receivable: expectedReceivable, payable: expectedPayable },
      "總覽往來摘要金額不符",
    );

    const user = await this.user();
    const rows = await query<{
      direction: string;
      original_amount: number;
      settled_amount: number;
      refund_offset_amount: number;
    }>(
      `SELECT d.direction::text AS direction,
              d.original_amount,
              COALESCE((SELECT SUM(s.amount) FROM settlements s
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id
                           AND s.settled_on <= $2::date), 0)::int AS settled_amount,
              COALESCE((SELECT SUM(ra.offset_amount)
                          FROM refund_allocations ra
                          JOIN refunds r ON r.ledger_id = ra.ledger_id AND r.refund_id = ra.refund_id
                         WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id
                           AND r.refund_date <= $2::date), 0)::int AS refund_offset_amount
         FROM debts d
        WHERE d.ledger_id = $1 AND d.occurred_on <= $2::date`,
      [user.ledgerId, asOf],
    );
    let authoritativeReceivable = 0;
    let authoritativePayable = 0;
    for (const row of rows) {
      const remaining = Number(row.original_amount) - Number(row.settled_amount) - Number(row.refund_offset_amount);
      if (remaining <= 0) continue;
      if (row.direction === "lent" || row.direction === "advanced") authoritativeReceivable += remaining;
      else if (["borrowed", "paid_by_other", "refund_payable"].includes(row.direction)) authoritativePayable += remaining;
    }
    assert.deepEqual(
      { receivable: authoritativeReceivable, payable: authoritativePayable },
      { receivable: expectedReceivable, payable: expectedPayable },
      `以 ${asOf} 為準從往來、結清與退款抵減重算的總額不符`,
    );

    const [year, month] = String(response.body.month).split("-").map(Number);
    const otherMonth = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
    const reread = await apiRequest("GET", "/overview", { cookie: user.cookie, query: { month: otherMonth } });
    assert.equal(reread.status, 200, `重新讀取 ${otherMonth} 總覽失敗：${JSON.stringify(reread.body)}`);
    assert.deepEqual(reread.body?.debtSummary, summary, "切換總覽月份不應改變往來摘要");
    this.lastResponse = response;
  },
);

// T238 `總覽的預算剩餘為 {剩餘}`
// 核對總覽預算剩餘，並以 monthly_budgets 與該月支出/退款重算權威值。
Then("總覽的預算剩餘為 {amount}", async function (this: LedgerWorld, remainingText: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取總覽");
  assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);
  const month = response.body?.month;
  assert.match(month, /^\d{4}-(0[1-9]|1[0-2])$/, "總覽回應月份格式應為 YYYY-MM");
  const expectedRemaining = parseAmount(remainingText);
  assert.equal(response.body?.budget?.remaining, expectedRemaining, "總覽預算剩餘與指定值不符");

  const user = await this.user();
  const [authoritative] = await query<{
    total_budget: number | null;
    expenses: number;
    refunds: number;
  }>(
    `SELECT mb.total_budget,
       COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                  WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
                    AND t.kind IN ('expense', 'split_payment', 'paid_by_other')), 0) AS expenses,
       COALESCE((SELECT SUM(r.self_amount)::int FROM refunds r
                  WHERE r.ledger_id = $1 AND to_char(r.refund_date, 'YYYY-MM') = $2), 0) AS refunds
       FROM monthly_budgets mb WHERE mb.ledger_id = $1 AND to_char(mb.month, 'YYYY-MM') = $2`,
    [user.ledgerId, month],
  );
  assert.ok(authoritative, `${month} 的總支出預算未設定`);
  assert.notEqual(authoritative.total_budget, null, `${month} 的總支出預算未設定`);
  const expectedFromDatabase = authoritative.total_budget! - (authoritative.expenses - authoritative.refunds);
  assert.equal(response.body?.budget?.totalBudget, authoritative.total_budget, "總覽總支出預算與資料庫不符");
  assert.equal(response.body?.budget?.remaining, expectedFromDatabase, "總覽預算剩餘與資料庫支出/退款重算值不符");
});

// T239 `總覽的預算剩餘為未設定`
// 確認未設定預算以 null 表示，且資料庫中沒有該月已設定的總支出預算。
Then("總覽的預算剩餘為未設定", async function (this: LedgerWorld) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取總覽");
  assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);
  const month = response.body?.month;
  assert.match(month, /^\d{4}-(0[1-9]|1[0-2])$/, "總覽回應月份格式應為 YYYY-MM");
  assert.equal(response.body?.budget?.totalBudget, null, "未設定預算的總額應為 null");
  assert.equal(response.body?.budget?.remaining, null, "未設定預算的剩餘金額應為 null，不得顯示 0 或超支金額");

  const user = await this.user();
  const [configured] = await query<{ total_budget: number | null }>(
    `SELECT total_budget FROM monthly_budgets
      WHERE ledger_id = $1 AND to_char(month, 'YYYY-MM') = $2`,
    [user.ledgerId, month],
  );
  assert.ok(configured === undefined || configured.total_budget === null, `${month} 不應有已設定的總支出預算`);
});

// T240 `需要處理事項包含固定扣款 "{內容}"`
// 確認總覽列出預期固定支出期，且待處理期仍未成為收支交易。
Then('需要處理事項包含固定扣款 {string}', async function (this: LedgerWorld, content: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取總覽");
  assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);
  const [planName, dueDateText, amountText, ...extra] = content.trim().split(/\s+/);
  assert.ok(planName && dueDateText && amountText && extra.length === 0, `固定扣款內容須為「名稱 日期 金額」：${content}`);
  const dueDate = parseDate(dueDateText);
  const plannedAmount = parseAmount(amountText);
  const fixedPeriods = response.body?.actionItems?.fixedPeriods;
  assert.ok(Array.isArray(fixedPeriods), "總覽回應缺少 actionItems.fixedPeriods 陣列");
  assert.ok(
    fixedPeriods.some((period: { planName?: string; dueDate?: string; plannedAmount?: number; planKind?: string; status?: string }) =>
      period.planName === planName && period.dueDate === dueDate && period.plannedAmount === plannedAmount
        && period.planKind === "fixed" && period.status === "pending"),
    `總覽近期固定扣款未包含「${planName} ${dueDate} ${plannedAmount}」：${JSON.stringify(fixedPeriods)}`,
  );

  const user = await this.user();
  const [plan] = await query<{
    plan_id: string;
    start_month: string;
    day_of_month: number;
    planned_amount: number;
    status: string;
  }>(
    `SELECT plan_id, to_char(start_month, 'YYYY-MM-DD') AS start_month, days_of_month[1] AS day_of_month, planned_amount, status::text AS status
       FROM plans WHERE ledger_id = $1 AND name = $2 AND kind = 'fixed'`,
    [user.ledgerId, planName],
  );
  assert.ok(plan, `資料庫找不到固定支出計畫「${planName}」`);
  const month = dueDate.slice(0, 7);
  const [startYear, startMonth] = plan.start_month.slice(0, 7).split("-").map(Number);
  const [year, monthNumber] = month.split("-").map(Number);
  const sequence = (year - startYear) * 12 + monthNumber - startMonth + 1;
  assert.ok(sequence > 0, `固定支出「${planName}」${month} 早於開始月份`);
  const expectedDay = Math.min(plan.day_of_month, new Date(Date.UTC(year, monthNumber, 0)).getUTCDate());
  assert.equal(dueDate, `${month}-${String(expectedDay).padStart(2, "0")}`, `固定支出「${planName}」期日期不符計畫規則`);
  assert.equal(plan.planned_amount, plannedAmount, `固定支出「${planName}」期預計金額與計畫不符`);

  const [storedPeriod] = await query<{ due_date: string; planned_amount: number; status: string; transaction_id: string | null }>(
    `SELECT to_char(due_date, 'YYYY-MM-DD') AS due_date, planned_amount, status::text AS status, transaction_id
       FROM plan_periods WHERE ledger_id = $1 AND plan_id = $2 AND sequence = $3`,
    [user.ledgerId, plan.plan_id, sequence],
  );
  if (storedPeriod) {
    assert.deepEqual(
      { dueDate: storedPeriod.due_date, plannedAmount: storedPeriod.planned_amount, status: storedPeriod.status, transactionId: storedPeriod.transaction_id },
      { dueDate, plannedAmount, status: "pending", transactionId: null },
      `固定支出「${planName}」${month} 權威期別應保持待處理`,
    );
  }
  const [totals] = await query<{ expense: number; refunds: number }>(
    `SELECT
       COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                  WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
                    AND t.kind IN ('expense', 'split_payment', 'paid_by_other')), 0) AS expense,
       COALESCE((SELECT SUM(r.self_amount)::int FROM refunds r
                  WHERE r.ledger_id = $1 AND to_char(r.refund_date, 'YYYY-MM') = $2), 0) AS refunds`,
    [user.ledgerId, month],
  );
  assert.ok(totals, `無法重算 ${month} 支出`);
  assert.equal(response.body?.totals?.expense, totals.expense - totals.refunds, "未入帳固定扣款不得計入總覽支出");
});

// T236 `分析的 {月份}支出、收入與淨收支與總覽相同，分別為 {支出}、{收入}、{淨收支}`
// 驗證分析該月數字，並重讀總覽及資料庫權威金額確認統計口徑相同。
Then(
  "分析的 {month}支出、收入與淨收支與總覽相同，分別為 {amount}、{amount}、{amount}",
  async function (this: LedgerWorld, month: string, expenseText: string, incomeText: string, netText: string) {
    const analysis = this.lastResponse;
    assert.ok(analysis, "尚未讀取分析");
    assert.equal(analysis.status, 200, `分析查詢應成功：${JSON.stringify(analysis.body)}`);
    const expense = parseAmount(expenseText);
    const income = parseAmount(incomeText);
    const net = parseAmount(netText);
    const analysisMonth = (analysis.body?.monthly as Array<{ month: string; expense: number; income: number; net: number }> | undefined)
      ?.find((row) => row.month === month);
    assert.ok(analysisMonth, `分析結果缺少 ${month} 的月份統計`);
    assert.deepEqual(
      { expense: analysisMonth.expense, income: analysisMonth.income, net: analysisMonth.net },
      { expense, income, net },
      `${month} 分析金額不符`,
    );
    const user = await this.user();
    const overview = await apiRequest("GET", "/overview", { cookie: user.cookie, query: { month } });
    assert.equal(overview.status, 200, `重讀 ${month} 總覽失敗：${JSON.stringify(overview.body)}`);
    assert.deepEqual(
      { expense: overview.body?.totals?.expense, income: overview.body?.totals?.income, net: overview.body?.totals?.net },
      { expense, income, net },
      `${month} 總覽與分析金額不一致`,
    );

    const [totals] = await query<{ grossExpense: number; refunds: number; income: number }>(
      `SELECT
         COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                    WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
                      AND t.kind IN ('expense', 'split_payment', 'paid_by_other')), 0) AS "grossExpense",
         COALESCE((SELECT SUM(r.self_amount)::int FROM refunds r
                    WHERE r.ledger_id = $1 AND to_char(r.refund_date, 'YYYY-MM') = $2), 0) AS refunds,
         COALESCE((SELECT SUM(t.amount)::int FROM transactions t
                    WHERE t.ledger_id = $1 AND to_char(t.transaction_date, 'YYYY-MM') = $2
                      AND t.kind = 'income'), 0) AS income`,
      [user.ledgerId, month],
    );
    assert.ok(totals, `無法從資料庫重算 ${month} 分析金額`);
    const authoritativeExpense = totals.grossExpense - totals.refunds;
    assert.deepEqual(
      { expense, income, net },
      { expense: authoritativeExpense, income: totals.income, net: totals.income - authoritativeExpense },
      `${month} 分析金額與資料庫權威狀態不符`,
    );
  },
);

// T224 `"{使用者}" 在另一台手機以同一個帳號登入`
// 以同一組 Better Auth 憑證建立第二個獨立 session，確認兩個 session 均屬於該使用者；回寫 world.sessions.second。
Given("{string} 在另一台手機以同一個帳號登入", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  const secondCookie = await signIn(baseUrl, user.email);
  assert.notEqual(secondCookie, user.cookie, "第二台手機應取得不同的 session cookie");

  const sessions = await query<{ session_count: number; cookie_count: number }>(
    `SELECT COUNT(*)::int AS session_count, COUNT(DISTINCT token)::int AS cookie_count
       FROM session
      WHERE "userId" = $1`,
    [user.userId],
  );
  assert.deepEqual(sessions[0], { session_count: 2, cookie_count: 2 }, "同一使用者應有兩筆不同的 session");
  this.sessions.second = { cookie: secondCookie };
});

// T226 `"{使用者}" 有借給 "{對象}" 的 {金額}，到期日 {到期日}`
// POST /debts 建立帶到期日的未結清借出，並驗證權威 debts 列與 world 參照。
Given(
  "{string} 有借給 {string} 的 {amount}，到期日 {date}",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, amountText: string, dueDateText: string) {
    const user = await this.user(userName);
    const counterpartyId = await ensureCounterparty(user.ledgerId, counterpartyName);
    const amount = parseAmount(amountText);
    const dueDate = parseDate(dueDateText);
    const occurredOn = "2026-10-01";
    const response = await apiRequest("POST", "/debts", {
      cookie: user.cookie,
      body: { counterparty: { counterpartyId }, direction: "lent", originalAmount: amount, occurredOn, dueOn: dueDate },
    });
    this.lastResponse = response;
    assert.equal(response.status, 201, `建立到期日為 ${dueDate} 的借出失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const debtId: string = response.body.debtId;
    const [stored] = await query<{
      debt_id: string;
      counterparty_id: string;
      direction: string;
      original_amount: number;
      due_date: string | null;
      settlements: number;
    }>(
      `SELECT d.debt_id, d.counterparty_id, d.direction::text AS direction, d.original_amount,
              to_char(d.due_on, 'YYYY-MM-DD') AS due_date,
              (SELECT count(*)::int FROM settlements s WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id) AS settlements
         FROM debts d WHERE d.debt_id = $1 AND d.ledger_id = $2`,
      [debtId, user.ledgerId],
    );
    assert.deepEqual(stored, {
      debt_id: debtId,
      counterparty_id: counterpartyId,
      direction: "lent",
      original_amount: amount,
      due_date: dueDate,
      settlements: 0,
    }, "到期借出的權威狀態不符");

    const refs = (this.debts[counterpartyName] ??= {});
    let key = `lent:${occurredOn}`;
    for (let n = 2; key in refs; n += 1) key = `lent:${occurredOn}#${n}`;
    refs[key] = { id: debtId, direction: "lent", occurredOn, dueDate, counterpartyId, amount };
  },
);

// T231 `"{使用者}" 搜尋所有紀錄，條件如下：`
// 將 DSL 條件轉成 GET /records query；名稱解析只讀既有參照，查詢前後確認帳本沒有變動。
When(
  "{string} 搜尋所有紀錄，條件如下：",
  async function (this: LedgerWorld, userName: string, dataTable: DataTable) {
    const user = await this.user(userName);
    const rows = dataTable.hashes();
    assert.ok(rows.length > 0, "搜尋條件表至少要有一筆條件");
    const filters: Record<string, string> = {};

    for (const row of rows) {
      const condition = row["條件"]?.trim();
      const value = row["值"]?.trim();
      assert.ok(condition && value, `搜尋條件與值皆必填：${JSON.stringify(row)}`);
      switch (condition) {
        case "月份":
          filters.month = value;
          break;
        case "起日":
          filters.from = parseDate(value);
          break;
        case "迄日":
          filters.to = parseDate(value);
          break;
        case "類型": {
          const recordType: Record<string, string> = { 支出: "expense", 收入: "income", 往來: "debt" };
          assert.ok(recordType[value], `不支援的紀錄類型：${value}`);
          filters.recordType = recordType[value]!;
          break;
        }
        case "分類": {
          const [category] = await query<{ category_id: string }>(
            "SELECT category_id FROM categories WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1",
            [user.ledgerId, value],
          );
          assert.ok(category, `找不到分類「${value}」`);
          filters.categoryId = category.category_id;
          break;
        }
        case "付款來源": {
          const [source] = await query<{ payment_source_id: string }>(
            "SELECT payment_source_id FROM payment_sources WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1",
            [user.ledgerId, value],
          );
          assert.ok(source, `找不到付款來源「${value}」`);
          filters.paymentSourceId = source.payment_source_id;
          break;
        }
        case "關鍵字":
          filters.q = value;
          break;
        case "資料來源": {
          const channels: Record<string, string> = {
            網站: "web", 網頁: "web", 捷徑: "shortcut", LINE: "line", 帳單補記: "csv", 固定項目: "fixed_plan",
            分期: "installment_plan", 資料匯入: "data_import",
          };
          filters.channel = channels[value] ?? value;
          break;
        }
        case "對帳狀態": {
          const statuses: Record<string, string> = { 未對帳: "unreconciled", 已對帳: "reconciled" };
          filters.reconciliationStatus = statuses[value] ?? value;
          break;
        }
        // N01 精確條件：商家／項目的值可用 {U+3000} 等碼位寫法寫出前後空白，原樣送出由伺服器正規化。
        case "商家":
          filters.merchant = decodeEscapes(value);
          break;
        case "項目":
          filters.title = decodeEscapes(value);
          break;
        case "未填商家":
          assert.equal(value, "是", "未填商家條件的值只能是「是」");
          filters.noMerchant = "1";
          break;
        case "分類範圍":
          assert.equal(value, "只含直接記在大類", "分類範圍條件的值只能是「只含直接記在大類」");
          filters.categoryScope = "direct";
          break;
        default:
          assert.fail(`不支援的搜尋條件：${condition}`);
      }
    }

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("GET", "/records", { cookie: user.cookie, query: filters });
    this.memo.lastRecordsUrl = `/records?${new URLSearchParams(filters)}`;
    this.memo.lastRecordsQuery = { path: this.memo.lastRecordsUrl, cookie: user.cookie, response: this.lastResponse };
    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(changedTables(this.beforeSnapshot, after), [], "GET /records 不得改動帳本資料");
  },
);

// T227 `"{使用者}" 查看 {月份}總覽`
// 依 DSL 呼叫 GET /overview?month=，並將回應保存供後續 Then 使用。
When(
  "{string} 查看 {month}總覽",
  async function (this: LedgerWorld, userName: string, month: string) {
    const user = await this.user(userName);
    const response = await apiRequest("GET", "/overview", { cookie: user.cookie, query: { month } });
    assert.equal(response.status, 200, `讀取「${userName}」${month} 總覽失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body?.month, month, `總覽回應月份應為 ${month}：${JSON.stringify(response.body)}`);
    this.lastResponse = response;
  },
);

// T228 `"{使用者}" 在另一台手機查看 {月份}總覽`
// 以第二台手機的 session 呼叫 GET /overview?month=，並將回應保存供後續 Then 使用。
When(
  "{string} 在另一台手機查看 {month}總覽",
  async function (this: LedgerWorld, userName: string, month: string) {
    const session = this.sessions.second;
    assert.ok(session, `「${userName}」尚未建立第二台手機的登入 session`);
    const response = await apiRequest("GET", "/overview", { cookie: session.cookie, query: { month } });
    assert.equal(response.status, 200, `第二台手機讀取「${userName}」${month} 總覽失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body?.month, month, `第二台手機總覽回應月份應為 ${month}：${JSON.stringify(response.body)}`);
    this.lastResponse = response;
  },
);

// T229 `"{使用者}" 以月份 "{月份字串}" 查看總覽`
// 原樣送出月份字串並回寫回應；拒絕情境由共用 Then 檢查錯誤。
When(
  "{string} 以月份 {string} 查看總覽",
  async function (this: LedgerWorld, userName: string, monthString: string) {
    const user = await this.user(userName);
    this.lastResponse = await apiRequest("GET", "/overview", {
      cookie: user.cookie,
      query: { month: monthString },
    });
  },
);
// T230 `"{使用者}" 查看 {起月}至 {迄月}的分析`
// 以月份範圍呼叫 GET /analysis，保存回應供後續 Then 驗證；保留錯誤回應給拒絕情境檢查。
When(
  "{string} 查看 {month}至 {month}的分析",
  async function (this: LedgerWorld, userName: string, fromMonth: string, toMonth: string) {
    const user = await this.user(userName);
    this.lastResponse = await apiRequest("GET", "/analysis", {
      cookie: user.cookie,
      query: { fromMonth, toMonth },
    });
  },
);
// T225：建立同來源、同日、同額支出，再確認單列帳單並驗證疑似相符權威狀態。
Given(
  /^"([^\"]+)" 有一列 "([^\"]+)" 帳單疑似相符待確認$/,
  async function (this: LedgerWorld, userName: string, paymentSourceName: string) {
    const user = await this.user(userName);
    const description = "疑似相符測試消費";
    const transactionDate = "2026-11-10";
    const amount = 450;
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, paymentSourceName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");

    const expense = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      body: {
        kind: "expense",
        amount,
        title: description,
        transactionDate,
        categoryId,
        paymentSourceId,
        paymentMethod: paymentSourceName.includes("現金") ? "cash" : "credit_card",
      },
    });
    assert.equal(expense.status, 201, `建立疑似相符支出失敗（${expense.status}）：${JSON.stringify(expense.body)}`);
    const transactionId: string = expense.body.transactionId;
    const [storedExpense] = await query<{ amount: number; transaction_date: string; payment_source_id: string }>(
      `SELECT amount, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, payment_source_id
         FROM transactions WHERE transaction_id = $1 AND ledger_id = $2`,
      [transactionId, user.ledgerId],
    );
    assert.ok(storedExpense, "疑似相符支出未寫入 transactions");
    assert.deepEqual(storedExpense, { amount, transaction_date: transactionDate, payment_source_id: paymentSourceId });
    this.transactions[description] = { id: transactionId, version: expense.body.version };

    const csv = buildCsv(["交易日", "消費金額", "商店"], [[transactionDate, String(amount), description]]);
    const form = new FormData();
    form.set("paymentSourceId", paymentSourceId);
    form.set("file", new Blob([csv], { type: "text/csv" }), `${paymentSourceName}-疑似相符.csv`);
    const uploaded = await apiRequest("POST", "/statement-imports", { cookie: user.cookie, rawBody: form });
    assert.equal(uploaded.status, 201, `上傳疑似相符帳單失敗（${uploaded.status}）：${JSON.stringify(uploaded.body)}`);
    const batchId: string = uploaded.body.batchId;
    const mapped = await apiRequest("PUT", `/statement-imports/${batchId}/column-mapping`, {
      cookie: user.cookie,
      ifMatch: uploaded.body.version,
      body: { date: "交易日", amount: "消費金額", description: "商店" },
    });
    assert.equal(mapped.status, 200, `設定疑似相符帳單欄位失敗（${mapped.status}）：${JSON.stringify(mapped.body)}`);
    const confirmed = await apiRequest("POST", `/statement-imports/${batchId}/confirm`, { cookie: user.cookie });
    assert.equal(confirmed.status, 200, `確認疑似相符帳單失敗（${confirmed.status}）：${JSON.stringify(confirmed.body)}`);

    const reread = await apiRequest("GET", `/statement-imports/${batchId}`, { cookie: user.cookie });
    assert.equal(reread.status, 200, "重新讀取疑似相符帳單失敗");
    const rows = reread.body.rows as Array<{ rowId: string; description: string; status: string }>;
    assert.equal(rows.length, 1, "疑似相符帳單應恰有一列");
    assert.equal(rows[0]?.description, description, "疑似相符帳單列摘要不符");
    assert.equal(rows[0]?.status, "suspected_match", "帳單列 API 狀態應為 suspected_match");
    const [storedRow] = await query<{ status: string; transaction_id: string | null; refund_id: string | null }>(
      `SELECT status::text AS status, transaction_id, refund_id
         FROM statement_import_rows WHERE row_id = $1 AND batch_id = $2 AND ledger_id = $3`,
      [rows[0]?.rowId, batchId, user.ledgerId],
    );
    assert.ok(storedRow, "資料庫找不到疑似相符帳單列");
    assert.equal(storedRow.status, "suspected_match", "statement_import_rows 狀態應為 suspected_match");
    assert.equal(storedRow.transaction_id, null, "疑似相符待確認列不可自動連結交易");
    assert.equal(storedRow.refund_id, null, "疑似相符待確認列不可連結退款");
    this.batches.current = { id: batchId, version: confirmed.body.version, paymentSource: paymentSourceName };
    this.importRows[description] = { id: rows[0]!.rowId, batchId, paymentSource: paymentSourceName };
    this.lastResponse = confirmed;
  },
);

// T232 `使用者 "{使用者}" 搜尋所有紀錄，條件如下：`
// 建立指定的另一位使用者與空帳本，以其登入 session 查詢，供隔離性 Then 步驟檢查結果。
When(
  '使用者 {string} 搜尋所有紀錄，條件如下：',
  async function (this: LedgerWorld, userName: string, dataTable: { hashes(): Array<Record<string, string>> }) {
    const user = await this.user(userName);
    const actor = this.currentUserName ? this.users[this.currentUserName] : undefined;
    assert.ok(!actor || actor.userId !== user.userId, `「${userName}」必須是另一位使用者`);

    const [counts] = await query<{ transactions: number; debts: number }>(
      `SELECT
         (SELECT count(*)::int FROM transactions WHERE ledger_id = $1) AS transactions,
         (SELECT count(*)::int FROM debts WHERE ledger_id = $1) AS debts`,
      [user.ledgerId],
    );
    assert.deepEqual(counts, { transactions: 0, debts: 0 }, `「${userName}」的測試帳本必須為空`);

    const queryParams: Record<string, string> = {};
    for (const row of dataTable.hashes()) {
      const condition = row["條件"];
      const value = row["值"];
      assert.ok(condition && value !== undefined, "搜尋條件表格必須包含條件與值");
      const key: Record<string, string> = {
        月份: "month", 起日: "from", 迄日: "to", 類型: "recordType",
        分類: "categoryId", 付款來源: "paymentSourceId", 關鍵字: "q",
        資料來源: "source", 對帳狀態: "reconciliationStatus",
        商家: "merchant", 項目: "title",
      };
      const param = key[condition];
      assert.ok(param, `不支援的搜尋條件「${condition}」`);
      queryParams[param] = condition === "類型"
        ? ({ 支出: "expense", 收入: "income", 往來: "debt" }[value] ?? value)
        : value;
    }
    this.lastResponse = await apiRequest("GET", "/records", { cookie: user.cookie, query: queryParams });
  },
);

// T233 `"{使用者}" 查看刪除 "{項目}" 的影響`
// 以 world.transactions[項目] 指定真實收支，查詢刪除影響並確認帳本未被修改。
When(
  "{string} 查看刪除 {string} 的影響",
  async function (this: LedgerWorld, userName: string, itemName: string) {
    const user = await this.user(userName);
    const transaction = this.transactions[itemName];
    assert.ok(transaction?.id, `找不到收支項目「${itemName}」的識別，無法查詢刪除影響`);

    const before = await takeSnapshot(user.ledgerId);
    const response = await apiRequest("POST", "/change-impact", {
      cookie: user.cookie,
      body: { targetType: "transaction", targetId: transaction.id, action: "delete" },
    });
    this.lastResponse = response;
    assert.equal(response.status, 200, `查詢收支「${itemName}」刪除影響失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(typeof response.body?.blocked, "boolean", "刪除影響回應缺少 blocked 狀態");
    assert.ok(Array.isArray(response.body?.blockingReasons), "刪除影響回應缺少 blockingReasons");
    assert.ok(Array.isArray(response.body?.effects), "刪除影響回應缺少 effects");

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(changedTables(before, after), [], "POST /change-impact 不得改動帳本資料");
  },
);

// T234：以隨機 UUID 查詢不存在收支的刪除影響；此操作只預覽影響，不修改資料。
When(
  '{string} 查看刪除一筆不存在收支的影響',
  async function (this: LedgerWorld, userName: string) {
    const user = await this.user(userName);
    this.lastResponse = await apiRequest("POST", "/change-impact", {
      cookie: user.cookie,
      body: {
        targetType: "transaction",
        action: "delete",
        targetId: crypto.randomUUID(),
      },
    });
  },
);

// T253 `影響包含 "{影響}"`
// 確認刪除影響回應 effects 中有 message 與指定文字完全相同的列。
Then("影響包含 {string}", async function (this: LedgerWorld, expectedMessage: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚未查詢變更影響");
  assert.equal(response.status, 200, `變更影響查詢應成功：${JSON.stringify(response.body)}`);
  const effects = response.body?.effects;
  assert.ok(Array.isArray(effects), "變更影響回應缺少 effects 清單");
  assert.ok(
    effects.some((effect: { message?: unknown }) => effect.message === expectedMessage),
    `變更影響 effects 缺少 message 完全等於「${expectedMessage}」的列：${JSON.stringify(effects)}`,
  );
});

// T254 `影響標示刪除會被阻止，原因是 "{原因}"`
// 確認變更影響回應阻止刪除，且 blockingReasons 含指定原因原文。
Then("影響標示刪除會被阻止，原因是 {string}", async function (this: LedgerWorld, expectedReason: string) {
  const response = this.lastResponse;
  assert.ok(response, "尚未查詢變更影響");
  assert.equal(response.status, 200, `變更影響查詢應成功：${JSON.stringify(response.body)}`);
  assert.equal(response.body?.blocked, true, "變更影響應標示刪除會被阻止");
  const blockingReasons = response.body?.blockingReasons;
  assert.ok(Array.isArray(blockingReasons), "變更影響回應缺少 blockingReasons 清單");
  assert.ok(
    blockingReasons.some((reason: { message?: unknown }) => reason.message === expectedReason),
    `變更影響 blockingReasons 缺少 message 完全等於「${expectedReason}」的列：${JSON.stringify(blockingReasons)}`,
  );
});

// T255 `影響列出退款 {日期} {金額}`
// 以 effect 的退款識別連回 refunds 權威列，確認影響回應列出指定日期與金額。
Then("影響列出退款 {date} {amount}", async function (this: LedgerWorld, refundDate: string, amount: number) {
  const response = this.lastResponse;
  assert.ok(response, "尚未查詢變更影響");
  assert.equal(response.status, 200, `變更影響查詢應成功：${JSON.stringify(response.body)}`);
  const effects = response.body?.effects;
  assert.ok(Array.isArray(effects), "變更影響回應缺少 effects 清單");
  const refundEffects = effects.filter((effect: { type?: unknown }) => effect.type === "refund");
  assert.ok(refundEffects.length > 0, `變更影響 effects 缺少退款影響：${JSON.stringify(effects)}`);

  const user = await this.user();
  const stored = await query<{ refund_id: string; refund_date: string; amount: number }>(
    `SELECT r.refund_id::text AS refund_id, to_char(r.refund_date, 'YYYY-MM-DD') AS refund_date, r.amount
       FROM refunds r
      WHERE r.ledger_id = $1
      ORDER BY r.refund_date, r.refund_id`,
    [user.ledgerId],
  );
  const expectedRefund = stored.find((refund) => refund.refund_date === refundDate && refund.amount === amount);
  assert.ok(expectedRefund, `refunds 權威資料缺少 ${refundDate} ${amount}：${JSON.stringify(stored)}`);
  assert.ok(
    refundEffects.some((effect: { message?: unknown }) =>
      typeof effect.message === "string" && effect.message.includes(refundDate) && effect.message.includes(String(amount))),
    `變更影響未呈現 ${refundDate} ${amount}：${JSON.stringify(refundEffects)}`,
  );
});

// T241 `需要處理事項如下：`
// 對照三種提醒的 DataTable 與 overview DTO，並以 plan_periods、statement_import_rows、debts 驗證權威資料。
Then("需要處理事項如下：", async function (this: LedgerWorld, dataTable: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取總覽");
  assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);
  const rows = dataTable.hashes();
  assert.ok(rows.length > 0, "需要處理事項表至少要有一列");
  const actionItems = response.body?.actionItems;
  assert.ok(actionItems && typeof actionItems === "object", "總覽回應缺少 actionItems");
  assert.ok(Array.isArray(actionItems.installmentPeriods), "actionItems.installmentPeriods 必須是陣列");
  assert.ok(Array.isArray(actionItems.dueDebts), "actionItems.dueDebts 必須是陣列");
  const review = actionItems.statementRowsToReview;
  assert.ok(review && typeof review === "object", "actionItems.statementRowsToReview 必須是物件");

  const user = await this.user();
  for (const row of rows) {
    const category = row["類別"]?.trim();
    const content = row["內容"]?.trim();
    assert.ok(category && content, `需要處理事項的類別與內容皆必填：${JSON.stringify(row)}`);
    switch (category) {
      case "分期待處理期": {
        const match = /^(.*) 第 (\d+) 期 ([\d,]+)$/.exec(content);
        assert.ok(match, `分期內容格式應為「名稱 第 N 期 金額」：${content}`);
        const [, planName, sequenceText, amountText] = match;
        const sequence = Number(sequenceText);
        const amount = parseAmount(amountText!);
        const periods = actionItems.installmentPeriods as Array<Record<string, unknown>>;
        const period = periods.find((item) => item.planName === planName && item.sequence === sequence);
        assert.ok(period, `總覽缺少分期「${planName}」第 ${sequence} 期：${JSON.stringify(periods)}`);
        assert.equal(period.planKind, "installment", "該提醒必須是分期計畫的一期");
        assert.equal(typeof period.plannedAmount, "number", "分期 plannedAmount 必須是數字");
        assert.equal(period.plannedAmount, amount, `分期「${planName}」第 ${sequence} 期金額不符`);
        const [stored] = await query<{ plan_name: string; sequence: number; planned_amount: number; status: string }>(
          `SELECT p.name AS plan_name, pp.sequence, pp.planned_amount, pp.status::text AS status
             FROM plan_periods pp JOIN plans p ON p.plan_id = pp.plan_id AND p.ledger_id = pp.ledger_id
            WHERE pp.ledger_id = $1 AND pp.plan_id = $2 AND pp.sequence = $3`,
          [user.ledgerId, period.planId, sequence],
        );
        assert.deepEqual(stored, { plan_name: planName, sequence, planned_amount: amount, status: "pending" }, "分期期別權威狀態不符");
        break;
      }
      case "帳單待確認": {
        const match = /^疑似相符 (\d+) 列$/.exec(content);
        assert.ok(match, `帳單內容格式應為「疑似相符 N 列」：${content}`);
        const count = Number(match[1]);
        assert.equal(typeof review.suspectedMatch, "number", "statementRowsToReview.suspectedMatch 必須是數字");
        assert.equal(review.suspectedMatch, count, "疑似相符帳單列數不符");
        const [stored] = await query<{ count: number }>(
          `SELECT count(*)::int AS count FROM statement_import_rows
            WHERE ledger_id = $1 AND status = 'suspected_match'`,
          [user.ledgerId],
        );
        assert.equal(stored?.count, count, "疑似相符帳單列權威數量不符");
        break;
      }
      case "即將到期往來": {
        const match = /^(.*) ([\d,]+) (\d{4}-\d{2}-\d{2}) 到期$/.exec(content);
        assert.ok(match, `往來內容格式應為「對象 金額 YYYY-MM-DD 到期」：${content}`);
        const [, counterpartyName, amountText, dueOn] = match;
        const amount = parseAmount(amountText!);
    const debts = actionItems.dueDebts as ApiPayload[];
        const debt = debts.find((item) => item.counterparty?.name === counterpartyName && item.dueOn === dueOn);
        assert.ok(debt, `總覽缺少「${counterpartyName}」${dueOn} 到期往來：${JSON.stringify(debts)}`);
        assert.equal(typeof debt.remainingAmount, "number", "到期往來 remainingAmount 必須是數字");
        assert.equal(debt.remainingAmount, amount, `「${counterpartyName}」到期往來剩餘金額不符`);
        const [stored] = await query<{ name: string; due_on: string; remaining_amount: number }>(
          `SELECT c.name, to_char(d.due_on, 'YYYY-MM-DD') AS due_on,
                  d.original_amount - COALESCE((SELECT SUM(s.amount)::int FROM settlements s WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0) AS remaining_amount
             FROM debts d JOIN counterparties c ON c.counterparty_id = d.counterparty_id AND c.ledger_id = d.ledger_id
            WHERE d.ledger_id = $1 AND d.debt_id = $2`,
          [user.ledgerId, debt.debtId],
        );
        assert.deepEqual(stored, { name: counterpartyName, due_on: dueOn, remaining_amount: amount }, "到期往來權威狀態不符");
        break;
      }
      default:
        assert.fail(`不支援的需要處理事項類別：「${category}」`);
    }
  }
});

// T244 `搜尋結果列出 {項目清單} 與借給 "{對象}" 的 {金額}`
// 比對搜尋 API 的收支項目與借出往來，並核對對象及本金的資料庫權威列。
Then(
  /^搜尋結果列出 (.+) 與借給 "([^"]+)" 的 (.+)$/,
  async function (this: LedgerWorld, listText: string, counterpartyName: string, amountText: string) {
    const response = this.lastResponse;
    assert.ok(response, "尚未搜尋紀錄");
    assert.equal(response.status, 200, `搜尋紀錄應成功：${JSON.stringify(response.body)}`);
    const expectedTitles = parseList(listText);
    assert.ok(expectedTitles.length > 0, "搜尋結果收支項目清單不可為空");
    const amount = parseAmount(amountText);
    const items = response.body?.items;
    assert.ok(Array.isArray(items), "搜尋回應缺少 items 清單");

    const transactionTitles = items
      .filter((item: ApiPayload) => item.recordType !== "debt")
      .map((item: ApiPayload) => item.transaction?.title);
    // DSL 只要求收支列恰為這些項目，不比順序（順序由前端「所有紀錄依日期由新到舊排列」驗證）。
    assert.deepEqual([...transactionTitles].sort(), [...expectedTitles].sort(), "搜尋結果收支項目或筆數不符");
    const debtRows = items.filter((item: ApiPayload) => item.recordType === "debt");
    assert.equal(debtRows.length, 1, "搜尋結果應恰有一筆借出往來");
    const debtRow = debtRows[0];
    assert.equal(debtRow.debt?.direction, "lent", "搜尋到的往來方向應為借出");
    assert.equal(debtRow.debt?.counterparty?.name, counterpartyName, "搜尋結果往來對象不符");
    assert.equal(debtRow.debt?.originalAmount, amount, "搜尋結果借出本金不符");

    const user = await this.user();
    const [stored] = await query<{
      debt_id: string;
      direction: string;
      counterparty_name: string;
      original_amount: number;
      settlement_total: number;
    }>(
      `SELECT d.debt_id, d.direction::text AS direction, c.name AS counterparty_name,
              d.original_amount,
              COALESCE((SELECT SUM(s.amount)::int FROM settlements s
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0) AS settlement_total
         FROM debts d
         JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.debt_id = $2`,
      [user.ledgerId, debtRow.debt?.debtId],
    );
    assert.deepEqual(stored, {
      debt_id: debtRow.debt?.debtId,
      direction: "lent",
      counterparty_name: counterpartyName,
      original_amount: amount,
      settlement_total: 0,
    }, "搜尋結果借出往來與資料庫權威狀態不符");
  },
);

// 待入帳合計只是提醒，不能混進支出統計。
Then('總覽的當月待入帳合計為 {amount}，本月支出仍為 {amount}', async function (this: LedgerWorld, pendingTotal: number, expense: number) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取總覽");
  assert.equal(response.status, 200, `總覽查詢應成功：${JSON.stringify(response.body)}`);
  assert.equal(response.body?.actionItems?.monthPendingTotal, pendingTotal, "當月待入帳合計不符");
  assert.equal(response.body?.totals?.expense, expense, "待入帳金額不可計入支出");
});
