// 權威 DSL：specs/truth/features/backend/收支/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest, testEndpoint } from "../support/api-client";
import { takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { parseAmount, parseDate } from "../../shared/parse";
import { ensureCategory, ensureCounterparty, ensurePaymentSource } from "../../shared/reference-data";

// T088 `"{使用者}" 在 {日期} 用 "{付款來源}" 記下代墊付款 "{項目}" 付款合計 {金額}，分攤如下：`
// 自己列為個人消費，其餘列按既有對象識別或新名稱送出；整組成功或整組不變。
When(
  '{string} 在 {date} 用 {string} 記下代墊付款 {string} 付款合計 {amount}，分攤如下：',
  async function (
    this: LedgerWorld,
    userName: string,
    transactionDate: string,
    sourceName: string,
    title: string,
    paymentTotal: number,
    table: DataTable,
  ) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    const [source] = await query<{ source_type: string }>(
      `SELECT source_type::text AS source_type FROM payment_sources
       WHERE ledger_id = $1 AND payment_source_id = $2`,
      [user.ledgerId, paymentSourceId],
    );
    assert.ok(source, `找不到付款來源「${sourceName}」`);
    const paymentMethodByType: Record<string, string> = {
      cash: "cash",
      credit_card: "credit_card",
      bank_account: "bank_transfer",
      e_wallet: "line_pay",
      other: "other",
    };
    const paymentMethod = paymentMethodByType[source.source_type];
    assert.ok(paymentMethod, `付款來源「${sourceName}」的類型無法用於收支：${source.source_type}`);

    const rows = table.hashes();
    let selfShare = 0;
    const shares: Array<{ counterparty: { counterpartyId: string } | { newName: string }; amount: number; name: string }> = [];
    for (const row of rows) {
      const name = row["分攤"]?.trim();
      const amountText = row["金額"];
      assert.ok(name, "代墊分攤表每列都必須指定分攤對象");
      assert.ok(amountText !== undefined, `代墊分攤「${name}」缺少金額`);
      const amount = parseAmount(amountText);
      if (name === "自己") {
        selfShare = amount;
        continue;
      }

      const [existing] = await query<{ counterparty_id: string }>(
        `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
        [user.ledgerId, name],
      );
      shares.push({
        counterparty: existing ? { counterpartyId: existing.counterparty_id } : { newName: name },
        amount,
        name,
      });
    }

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/split-payments", {
      cookie: user.cookie,
      body: {
        paymentTotal,
        selfShare,
        shares: shares.map(({ counterparty, amount }) => ({ counterparty, amount })),
        title,
        transactionDate,
        categoryId,
        paymentMethod,
        paymentSourceId,
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status === 201) {
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `記下代墊付款「${title}」的回應缺少 transactionId：${JSON.stringify(this.lastResponse.body)}`);
      const [transaction] = await query<{
        kind: string;
        amount: number;
        payment_total: number | null;
        transaction_date: string;
        category_id: string | null;
        payment_source_id: string | null;
        payment_method: string | null;
        version: number;
      }>(
        `SELECT kind::text AS kind, amount, payment_total,
                to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
                category_id, payment_source_id, payment_method::text AS payment_method, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.deepEqual(
        transaction && {
          kind: transaction.kind,
          amount: transaction.amount,
          paymentTotal: transaction.payment_total,
          transactionDate: transaction.transaction_date,
          categoryId: transaction.category_id,
          paymentSourceId: transaction.payment_source_id,
          paymentMethod: transaction.payment_method,
        },
        {
          kind: "split_payment",
          amount: selfShare,
          paymentTotal,
          transactionDate,
          categoryId,
          paymentSourceId,
          paymentMethod,
        },
        `代墊付款「${title}」的權威交易資料不符`,
      );

      const debtRows = await query<{
        debt_id: string;
        counterparty_id: string;
        counterparty_name: string;
        direction: string;
        original_amount: number;
        source_transaction_id: string | null;
      }>(
        `SELECT d.debt_id, d.counterparty_id, c.name AS counterparty_name,
                d.direction::text AS direction, d.original_amount, d.source_transaction_id
           FROM debts d JOIN counterparties c
             ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
          WHERE d.ledger_id = $1 AND d.source_transaction_id = $2
          ORDER BY c.name, d.debt_id`,
        [user.ledgerId, transactionId],
      );
      assert.equal(debtRows.length, shares.length, `代墊付款「${title}」的往來筆數不符`);
      const actualShares = debtRows
        .map((debt) => ({ name: debt.counterparty_name, direction: debt.direction, amount: debt.original_amount, sourceId: debt.source_transaction_id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const expectedShares = shares
        .map((share) => ({ name: share.name, direction: "advanced", amount: share.amount, sourceId: transactionId }))
        .sort((a, b) => a.name.localeCompare(b.name));
      assert.deepEqual(actualShares, expectedShares, `代墊付款「${title}」的對象往來不符`);

      this.transactions[title] = { id: transactionId, version: transaction.version };
      this.debts[title] ??= {};
      for (const debt of debtRows) {
        this.debts[title][debt.counterparty_name] = { id: debt.debt_id };
      }
    } else {
      assert.deepEqual(after.transactions, this.beforeSnapshot.transactions, `代墊付款「${title}」失敗後 transactions 不應變動`);
      assert.deepEqual(after.debts, this.beforeSnapshot.debts, `代墊付款「${title}」失敗後 debts 不應變動`);
      assert.deepEqual(after.counterparties, this.beforeSnapshot.counterparties, `代墊付款「${title}」失敗後 counterparties 不應變動`);
    }
  },
);

// T092 `"{使用者}" 記下 "{對象}" 在 {日期} 替自己付了 "{項目}" {金額}，分類 "{分類}"`
// POST /paid-by-other；成功時建立個人消費與 paid_by_other 待歸還往來，失敗時兩者都不寫入。
When(
  '{string} 記下 {string} 在 {date} 替自己付了 {string} {amount}，分類 {string}',
  async function (
    this: LedgerWorld,
    userName: string,
    payerName: string,
    transactionDate: string,
    title: string,
    amount: number,
    categoryName: string,
  ) {
    const user = await this.user(userName);
    const counterpartyId = await ensureCounterparty(user.ledgerId, payerName);
    const categoryId = await ensureCategory(user.ledgerId, categoryName, 'expense');
    this.counterparties[payerName] = { id: counterpartyId };
    this.categories[categoryName] ??= { id: categoryId };

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest('POST', '/paid-by-other', {
      cookie: user.cookie,
      body: {
        payer: { counterpartyId },
        amount,
        title,
        transactionDate,
        categoryId,
      },
    });

    if (this.lastResponse.status === 201) {
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `他人代付「${title}」回應缺少 transactionId`);
      const [transaction] = await query<{
        kind: string;
        amount: number;
        title: string;
        transaction_date: string;
        category_id: string;
        version: number;
      }>(
        `SELECT kind::text AS kind, amount, title, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, category_id, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.deepEqual(
        transaction && {
          kind: transaction.kind,
          amount: transaction.amount,
          title: transaction.title,
          transactionDate: transaction.transaction_date,
          categoryId: transaction.category_id,
        },
        { kind: 'paid_by_other', amount, title, transactionDate, categoryId },
        `他人代付「${title}」的交易狀態不符`,
      );

      const [debt] = await query<{
        debt_id: string;
        direction: string;
        original_amount: number;
        source_transaction_id: string | null;
        version: number;
      }>(
        `SELECT debt_id, direction::text AS direction, original_amount, source_transaction_id, version
           FROM debts WHERE ledger_id = $1 AND source_transaction_id = $2 AND counterparty_id = $3`,
        [user.ledgerId, transactionId, counterpartyId],
      );
      assert.deepEqual(
        debt && {
          direction: debt.direction,
          originalAmount: debt.original_amount,
          sourceTransactionId: debt.source_transaction_id,
        },
        { direction: 'paid_by_other', originalAmount: amount, sourceTransactionId: transactionId },
        `他人代付「${title}」應建立對「${payerName}」的待歸還往來`,
      );
      this.transactions[title] = { id: transactionId, version: transaction.version };
      const debtsOfTitle = (this.debts[title] ??= {});
      debtsOfTitle[payerName] = {
        id: debt.debt_id,
        version: debt.version,
        direction: debt.direction,
        counterpartyId,
        amount,
      };
    } else {
      const after = await takeSnapshot(user.ledgerId);
      assert.deepEqual(
        after,
        this.beforeSnapshot,
        `記錄他人代付「${title}」失敗後帳本內容應維持原狀（${this.lastResponse.status}）`,
      );
    }
  },
);

// T093 `"{使用者}" 記下他人代付的 "{項目}" {金額} 但沒有指定代付對象`
// 省略 payer 呼叫 POST /paid-by-other；該必要欄位缺漏時不得留下交易或往來。
When(
  '{string} 記下他人代付的 {string} {int} 但沒有指定代付對象',
  async function (this: LedgerWorld, userName: string, title: string, amount: number) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/paid-by-other", {
      cookie: user.cookie,
      body: {
        amount,
        categoryId,
        title,
        transactionDate: "2026-11-25",
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(
      after,
      this.beforeSnapshot,
      `未指定代付對象時不應新增任何帳務資料（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );
  },
);

// T089 `"{使用者}" 以分類 "{分類}" 記下代墊付款 "{項目}" 付款合計 {金額}，分攤如下：`
// 預設日期為固定測試時鐘的今天、付款來源為主要信用卡；整組成功或失敗時帳本不變。
When(
  '{string} 以分類 {string} 記下代墊付款 {string} 付款合計 {int}，分攤如下：',
  async function (
    this: LedgerWorld,
    userName: string,
    categoryName: string,
    title: string,
    paymentTotal: number,
    table: DataTable,
  ) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
    const [source] = await query<{ source_type: string }>(
      `SELECT source_type::text AS source_type FROM payment_sources
       WHERE ledger_id = $1 AND payment_source_id = $2`,
      [user.ledgerId, paymentSourceId],
    );
    assert.ok(source, "找不到付款來源「主要信用卡」");
    const paymentMethodByType: Record<string, string> = {
      cash: "cash",
      credit_card: "credit_card",
      bank_account: "bank_transfer",
      e_wallet: "line_pay",
      other: "other",
    };
    const paymentMethod = paymentMethodByType[source.source_type];
    assert.ok(paymentMethod, `付款來源「主要信用卡」的類型無法用於收支：${source.source_type}`);

    const rows = table.hashes();
    let selfShare = 0;
    const shares: Array<{ counterparty: { counterpartyId: string } | { newName: string }; amount: number; name: string }> = [];
    for (const row of rows) {
      const name = row["分攤"]?.trim();
      const amountText = row["金額"];
      assert.ok(name, "代墊分攤表每列都必須指定分攤對象");
      assert.ok(amountText !== undefined, `代墊分攤「${name}」缺少金額`);
      const amount = parseAmount(amountText);
      if (name === "自己") {
        selfShare = amount;
        continue;
      }
      const [existing] = await query<{ counterparty_id: string }>(
        `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
        [user.ledgerId, name],
      );
      shares.push({
        counterparty: existing ? { counterpartyId: existing.counterparty_id } : { newName: name },
        amount,
        name,
      });
    }

    const transactionDate = "2026-11-25";
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/split-payments", {
      cookie: user.cookie,
      body: {
        paymentTotal,
        selfShare,
        shares: shares.map(({ counterparty, amount }) => ({ counterparty, amount })),
        title,
        transactionDate,
        categoryId,
        paymentMethod,
        paymentSourceId,
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status === 201) {
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `記下代墊付款「${title}」的回應缺少 transactionId：${JSON.stringify(this.lastResponse.body)}`);
      const [transaction] = await query<{
        kind: string;
        amount: number;
        payment_total: number | null;
        transaction_date: string;
        category_id: string | null;
        payment_source_id: string | null;
        payment_method: string | null;
        version: number;
      }>(
        `SELECT kind::text AS kind, amount, payment_total,
                to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
                category_id, payment_source_id, payment_method::text AS payment_method, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.deepEqual(
        transaction && {
          kind: transaction.kind,
          amount: transaction.amount,
          paymentTotal: transaction.payment_total,
          transactionDate: transaction.transaction_date,
          categoryId: transaction.category_id,
          paymentSourceId: transaction.payment_source_id,
          paymentMethod: transaction.payment_method,
        },
        {
          kind: "split_payment",
          amount: selfShare,
          paymentTotal,
          transactionDate,
          categoryId,
          paymentSourceId,
          paymentMethod,
        },
        `代墊付款「${title}」的權威交易資料不符`,
      );

      const debtRows = await query<{
        debt_id: string;
        counterparty_id: string;
        counterparty_name: string;
        direction: string;
        original_amount: number;
        source_transaction_id: string | null;
      }>(
        `SELECT d.debt_id, d.counterparty_id, c.name AS counterparty_name,
                d.direction::text AS direction, d.original_amount, d.source_transaction_id
           FROM debts d JOIN counterparties c
             ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
          WHERE d.ledger_id = $1 AND d.source_transaction_id = $2
          ORDER BY c.name, d.debt_id`,
        [user.ledgerId, transactionId],
      );
      assert.equal(debtRows.length, shares.length, `代墊付款「${title}」的往來筆數不符`);
      const actualShares = debtRows
        .map((debt) => ({ name: debt.counterparty_name, direction: debt.direction, amount: debt.original_amount, sourceId: debt.source_transaction_id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const expectedShares = shares
        .map((share) => ({ name: share.name, direction: "advanced", amount: share.amount, sourceId: transactionId }))
        .sort((a, b) => a.name.localeCompare(b.name));
      assert.deepEqual(actualShares, expectedShares, `代墊付款「${title}」的對象往來不符`);

      this.transactions[title] = { id: transactionId, version: transaction.version };
      this.debts[title] ??= {};
      for (const debt of debtRows) this.debts[title][debt.counterparty_name] = { id: debt.debt_id };
    } else {
      assert.deepEqual(after.transactions, this.beforeSnapshot.transactions, `代墊付款「${title}」失敗後 transactions 不應變動`);
      assert.deepEqual(after.debts, this.beforeSnapshot.debts, `代墊付款「${title}」失敗後 debts 不應變動`);
      assert.deepEqual(after.counterparties, this.beforeSnapshot.counterparties, `代墊付款「${title}」失敗後 counterparties 不應變動`);
    }
  },
);

// T091 `"{使用者}" 把 "{項目}" 整組改為付款合計 {金額}，分攤如下：`
// 以目前交易版本 PUT 整組替換付款與分攤；成功時驗證交易及各往來，失敗時確認交易、往來與退款均未變。
When(
  '{string} 把 {string} 整組改為付款合計 {int}，分攤如下：',
  async function (this: LedgerWorld, userName: string, title: string, paymentTotal: number, table: DataTable) {
    const user = await this.user(userName);
    const transactionRef = this.transactions[title];
    assert.ok(transactionRef, `world.transactions 沒有「${title}」`);

    const [transaction] = await query<{
      transaction_id: string;
      kind: string;
      amount: number;
      payment_total: number | null;
      version: number;
    }>(
      `SELECT transaction_id, kind::text AS kind, amount, payment_total, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    assert.ok(transaction, `資料庫找不到代墊付款「${title}」`);
    assert.equal(transaction.kind, "split_payment", `「${title}」不是代墊付款`);

    const previousDebts = await query<{
      debt_id: string;
      counterparty_id: string;
      counterparty_name: string;
      direction: string;
      original_amount: number;
      source_transaction_id: string | null;
    }>(
      `SELECT d.debt_id, d.counterparty_id, c.name AS counterparty_name,
              d.direction::text AS direction, d.original_amount, d.source_transaction_id
         FROM debts d JOIN counterparties c
           ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.source_transaction_id = $2
        ORDER BY c.name, d.debt_id`,
      [user.ledgerId, transaction.transaction_id],
    );
    assert.ok(previousDebts.every((debt) => debt.direction === "advanced"), `「${title}」含非代墊來源往來`);

    let selfShare: number | undefined;
    const requestedShares: Array<{
      name: string;
      amount: number;
      debtId?: string;
      counterparty?: { counterpartyId: string } | { newName: string };
    }> = [];
    for (const row of table.hashes()) {
      const name = row["分攤"]?.trim();
      assert.ok(name, "代墊分攤表每列都必須指定分攤對象");
      const amountText = row["金額"];
      assert.ok(amountText !== undefined, `代墊分攤「${name}」缺少金額`);
      const amount = parseAmount(amountText);
      if (name === "自己") {
        assert.equal(selfShare, undefined, "代墊分攤表不可重複列出自己");
        selfShare = amount;
        continue;
      }

      const oldDebt = previousDebts.find((debt) => debt.counterparty_name === name);
      if (oldDebt) {
        requestedShares.push({ name, amount, debtId: oldDebt.debt_id });
        continue;
      }
      const [counterparty] = await query<{ counterparty_id: string }>(
        `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
        [user.ledgerId, name],
      );
      requestedShares.push({
        name,
        amount,
        counterparty: counterparty ? { counterpartyId: counterparty.counterparty_id } : { newName: name },
      });
    }
    assert.notEqual(selfShare, undefined, "代墊分攤表必須包含自己的分攤金額");

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("PUT", `/split-payments/${transaction.transaction_id}`, {
      cookie: user.cookie,
      ifMatch: transaction.version,
      body: {
        paymentTotal,
        selfShare,
        shares: requestedShares.map(({ name, ...share }) => {
          void name;
          return share;
        }),
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      const [updatedTransaction] = await query<{
        kind: string;
        amount: number;
        payment_total: number | null;
        version: number;
      }>(
        `SELECT kind::text AS kind, amount, payment_total, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transaction.transaction_id],
      );
      assert.deepEqual(
        updatedTransaction && {
          kind: updatedTransaction.kind,
          amount: updatedTransaction.amount,
          paymentTotal: updatedTransaction.payment_total,
          version: updatedTransaction.version,
        },
        { kind: "split_payment", amount: selfShare, paymentTotal, version: transaction.version + 1 },
        `代墊付款「${title}」的整組交易更新不符`,
      );

      const currentDebts = await query<{
        debt_id: string;
        counterparty_id: string;
        counterparty_name: string;
        direction: string;
        original_amount: number;
        source_transaction_id: string | null;
      }>(
        `SELECT d.debt_id, d.counterparty_id, c.name AS counterparty_name,
                d.direction::text AS direction, d.original_amount, d.source_transaction_id
           FROM debts d JOIN counterparties c
             ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
          WHERE d.ledger_id = $1 AND d.source_transaction_id = $2
          ORDER BY c.name, d.debt_id`,
        [user.ledgerId, transaction.transaction_id],
      );
      const expectedDebts = requestedShares
        .map(({ name, amount }) => ({ name, direction: "advanced", amount, sourceId: transaction.transaction_id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const actualDebts = currentDebts
        .map((debt) => ({ name: debt.counterparty_name, direction: debt.direction, amount: debt.original_amount, sourceId: debt.source_transaction_id }))
        .sort((a, b) => a.name.localeCompare(b.name));
      assert.deepEqual(actualDebts, expectedDebts, `代墊付款「${title}」的往來整組更新不符`);

      for (const expected of requestedShares) {
        const oldDebt = previousDebts.find((debt) => debt.counterparty_name === expected.name);
        if (oldDebt) {
          const updatedDebt = currentDebts.find((debt) => debt.counterparty_name === expected.name);
          assert.equal(updatedDebt?.debt_id, oldDebt.debt_id, `既有對象「${expected.name}」應保留往來識別`);
        }
      }
      transactionRef.version = updatedTransaction!.version;
      this.debts[title] = Object.fromEntries(currentDebts.map((debt) => [debt.counterparty_name, { id: debt.debt_id }]));
    } else {
      assert.deepEqual(after, this.beforeSnapshot, `整組修改「${title}」遭拒後，交易、往來與退款應維持舊值`);
    }
  },
);

// T086 `"{使用者}" 刪除 "{項目}"`
// 以目前版本刪除交易。成功時交易與來源往來移除、已連期與帳單列解除關聯並回到待處理；失敗時整個帳本不變。
When(
  '{string} 刪除 {string}',
  async function (this: LedgerWorld, userName: string, title: string) {
    const user = await this.user(userName);
    const transactionRef = this.transactions[title];
    assert.ok(transactionRef, `world.transactions 沒有「${title}」`);

    const [transaction] = await query<{ transaction_id: string; version: number }>(
      `SELECT transaction_id, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    assert.ok(transaction, `資料庫找不到收支「${title}」`);

    const linkedPeriods = await query<{ period_id: string }>(
      `SELECT period_id FROM plan_periods WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    const linkedStatementRows = await query<{ row_id: string }>(
      `SELECT row_id FROM statement_import_rows WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("DELETE", `/transactions/${transaction.transaction_id}`, {
      cookie: user.cookie,
      ifMatch: transaction.version,
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      const [deletedTransaction] = await query<{ transaction_id: string }>(
        `SELECT transaction_id FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transaction.transaction_id],
      );
      assert.equal(deletedTransaction, undefined, `收支「${title}」刪除後仍存在`);

      const remainingDebts = await query<{ debt_id: string }>(
        `SELECT debt_id FROM debts WHERE ledger_id = $1 AND source_transaction_id = $2`,
        [user.ledgerId, transaction.transaction_id],
      );
      assert.deepEqual(remainingDebts, [], `刪除「${title}」後來源往來應一併移除`);

      for (const { period_id: periodId } of linkedPeriods) {
        const [period] = await query<{ status: string; transaction_id: string | null; posting_method: string | null }>(
          `SELECT status::text AS status, transaction_id, posting_method::text AS posting_method
             FROM plan_periods WHERE ledger_id = $1 AND period_id = $2`,
          [user.ledgerId, periodId],
        );
        assert.deepEqual(
          period,
          { status: "pending", transaction_id: null, posting_method: null },
          `刪除「${title}」後連結期數應回到待處理`,
        );
      }

      for (const { row_id: rowId } of linkedStatementRows) {
        const [row] = await query<{ status: string; transaction_id: string | null }>(
          `SELECT status::text AS status, transaction_id FROM statement_import_rows WHERE ledger_id = $1 AND row_id = $2`,
          [user.ledgerId, rowId],
        );
        assert.deepEqual(
          row,
          { status: "pending", transaction_id: null },
          `刪除「${title}」後帳單列應回到待處理`,
        );
      }
    } else {
      assert.deepEqual(
        after,
        this.beforeSnapshot,
        `刪除「${title}」遭拒後帳本內容應維持原狀（${this.lastResponse.status}）`,
      );
    }
  },
);

// T087 `"{使用者}" 刪除一筆不存在的收支`
// 以隨機識別碼 DELETE 不存在的交易，帶 If-Match 1；帳本內容不得改變。
When("{string} 刪除一筆不存在的收支", async function (this: LedgerWorld, userName: string) {
  const { randomUUID } = await import("node:crypto");
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("DELETE", `/transactions/${randomUUID()}`, {
    cookie: user.cookie,
    ifMatch: 1,
  });

  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(
    after,
    this.beforeSnapshot,
    `刪除不存在的收支後帳本內容不應改變（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
  );
});

// T071 `"{使用者}" 已還給 "{對象}" "{項目}" 的代付 {金額}`
// 對 world.debts[項目][對象]（方向 paid_by_other）記錄一筆結清；日期預設為測試伺服器的今天。
// 權威狀態：settlements 新增一筆；回寫該往來的最新版本。
Given(
  "{string} 已還給 {string} {string} 的代付 {amount}",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, title: string, amount: number) {
    const user = await this.user(userName);
    const debtRef = this.debts[title]?.[counterpartyName];
    assert.ok(debtRef, `world.debts 沒有「${title}」對「${counterpartyName}」的往來`);

    const [debtBefore] = await query<{ direction: string; version: number }>(
      `SELECT direction::text AS direction, version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debtRef.id],
    );
    assert.ok(debtBefore, `資料庫找不到「${title}」對「${counterpartyName}」的往來`);
    assert.equal(debtBefore.direction, "paid_by_other", `「${title}」對「${counterpartyName}」應為他人代付往來`);

    const board = await apiRequest("GET", "/debts", { cookie: user.cookie });
    assert.equal(board.status, 200, `取得往來看板失敗（${board.status}）：${JSON.stringify(board.body)}`);
    const settledOn = parseDate(String(board.body.asOf));
    const before = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debtRef.id],
    );

    const response = await apiRequest("POST", `/debts/${debtRef.id}/settlements`, {
      cookie: user.cookie,
      body: { amount, settledOn },
    });
    assert.equal(
      response.status,
      201,
      `記錄「${counterpartyName}」歸還「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const beforeIds = new Set(before.map((row) => row.settlement_id));
    const added = (
      await query<{ settlement_id: string; settled_on: string; amount: number }>(
        `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
           FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, debtRef.id],
      )
    ).filter((row) => !beforeIds.has(row.settlement_id));
    assert.equal(added.length, 1, `「${counterpartyName}」歸還「${title}」應新增一筆 settlements`);
    assert.deepEqual(
      { settledOn: added[0].settled_on, amount: added[0].amount },
      { settledOn, amount },
      `「${counterpartyName}」歸還「${title}」的結清資料不符`,
    );

    const [debtAfter] = await query<{ version: number }>(
      `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debtRef.id],
    );
    assert.ok(debtAfter, `資料庫找不到「${title}」對「${counterpartyName}」的往來`);
    assert.ok(debtAfter.version > debtBefore.version, `「${title}」往來版本應在結清後遞增`);
    debtRef.version = debtAfter.version;
  },
);

// T084 `"{使用者}" 把 "{項目}" 的記帳日期改為 {日期}`
// 以目前版本只修改記帳日期，並確認 entry_date 已更新且版本遞增。
When(
  '{string} 把 {string} 的記帳日期改為 {date}',
  async function (this: LedgerWorld, userName: string, title: string, transactionDate: string) {
    const user = await this.user(userName);
    const transactionRef = this.transactions[title];
    assert.ok(transactionRef, `world.transactions 沒有「${title}」`);

    const [before] = await query<{ transaction_date: string; version: number }>(
      `SELECT to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    assert.ok(before, `資料庫找不到收支「${title}」`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest('PATCH', `/transactions/${transactionRef.id}`, {
      cookie: user.cookie,
      ifMatch: before.version,
      body: { transactionDate },
    });
    assert.equal(
      this.lastResponse.status,
      200,
      `修改「${title}」記帳日期失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );

    const [after] = await query<{ transaction_date: string; version: number }>(
      `SELECT to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    assert.ok(after, `修改後找不到收支「${title}」`);
    assert.equal(after.transaction_date, transactionDate, `收支「${title}」記帳日期未更新`);
    assert.ok(after.version > before.version, `收支「${title}」版本應遞增`);
    transactionRef.version = after.version;
  },
);

// T085 `"{使用者}" 把 "{項目}" 的分類改為 "{分類}"`
// 以目前版本只送分類欄位；成功後分類更新，遭拒時交易維持原值。
When(
  '{string} 把 {string} 的分類改為 {string}',
  async function (this: LedgerWorld, userName: string, title: string, categoryName: string) {
    const user = await this.user(userName);
    const transactionRef = this.transactions[title];
    assert.ok(transactionRef, `world.transactions 沒有「${title}」`);

    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
    const [before] = await query<{ category_id: string | null; version: number }>(
      `SELECT category_id, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    assert.ok(before, `資料庫找不到收支「${title}」`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("PATCH", `/transactions/${transactionRef.id}`, {
      cookie: user.cookie,
      ifMatch: before.version,
      body: { categoryId },
    });

    const [after] = await query<{ category_id: string | null; version: number }>(
      `SELECT category_id, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.ok(after, `修改後找不到收支「${title}」`);
      assert.equal(after.category_id, categoryId, `收支「${title}」分類未更新`);
      assert.ok(after.version > before.version, `收支「${title}」版本應遞增`);
      transactionRef.version = after.version;
    } else {
      assert.deepEqual(
        after,
        before,
        `修改「${title}」分類遭拒後交易應維持原狀（${this.lastResponse.status}）`,
      );
    }
  },
);

// T080 `"{使用者}" 在台北時間 {時間} 記下支出 "{項目}" {金額}，記帳日期 {日期}`
// 以明確的 Asia/Taipei offset 設定測試時鐘，記錄支出後核對資料庫日期與 world 參照。
When(
  /^"([^"]+)" 在台北時間 (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) 記下支出 "([^"]+)" (-?\d+)，記帳日期 (\d{4}-\d{2}-\d{2})$/,
  async function (
    this: LedgerWorld,
    userName: string,
    taipeiDateTime: string,
    title: string,
    amountText: string,
    transactionDate: string,
  ) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "現金");
    const taipeiIso = `${taipeiDateTime.replace(" ", "T")}:00+08:00`;

    const clockResponse = await testEndpoint("PUT", "clock", { now: taipeiIso });
    assert.equal(clockResponse.status, 200, `設定台北測試時間失敗（${clockResponse.status}）`);
    const clockBody = (await clockResponse.json()) as { now?: string };
    assert.equal(clockBody.now, new Date(taipeiIso).toISOString(), "測試伺服器時鐘未採用指定的台北時間");

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      body: {
        kind: "expense",
        amount: Number(amountText),
        title,
        transactionDate,
        categoryId,
        paymentSourceId,
        paymentMethod: "cash",
      },
    });

    assert.equal(
      this.lastResponse.status,
      201,
      `台北時間 ${taipeiDateTime} 記錄支出「${title}」失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );
    const transactionId: string | undefined = this.lastResponse.body?.transactionId;
    assert.ok(transactionId, `新增支出「${title}」的回應缺少 transactionId：${JSON.stringify(this.lastResponse.body)}`);

    const [stored] = await query<{ transaction_date: string; amount: number; title: string; version: number }>(
      `SELECT to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, amount, title, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionId],
    );
    assert.ok(stored, `台北時間 ${taipeiDateTime} 新增的支出「${title}」未寫入 transactions`);
    assert.deepEqual(
      { transactionDate: stored.transaction_date, amount: stored.amount, title: stored.title, version: stored.version },
      { transactionDate, amount: Number(amountText), title, version: 1 },
      `台北時間 ${taipeiDateTime} 支出「${title}」的權威資料不符`,
    );
    this.transactions[title] = { id: transactionId, version: stored.version };
  },
);

// T072 `下一次保存往來時系統會失敗`
// 啟用測試伺服器一次性故障注入；後續寫入流程會消耗此開關並回報暫時性錯誤。
Given("下一次保存往來時系統會失敗", async function () {
  const response = await testEndpoint("PUT", "fault");
  assert.equal(response.status, 200, "啟用往來故障注入應成功");
  assert.deepEqual(await response.json(), { armed: true }, "測試伺服器應回報已啟用一次性故障注入");
});

// T073 `系統暫時無法保存資料`
// 啟用測試伺服器的一次性寫入故障注入，讓下一個寫入交易在提交前失敗。
Given("系統暫時無法保存資料", async function () {
  const response = await testEndpoint("PUT", "fault");
  assert.equal(response.status, 200, "啟用暫時性保存故障應成功");
  assert.deepEqual(await response.json(), { armed: true }, "測試伺服器應回報已啟用一次性故障注入");
});

// T075 `其他入口已代 "{使用者}" 以來源事件 "{事件}" 記下支出 "{項目}" {金額}，記帳日期 {日期}`
// 以來源事件識別送出支出，確認交易與 source_event_receipts 都落地，並保存回應供後續重送比較。
Given(
  "其他入口已代 {string} 以來源事件 {string} 記下支出 {string} {int}，記帳日期 {date}",
  async function (this: LedgerWorld, userName: string, eventKey: string, title: string, amount: number, transactionDate: string) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");
    const response = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      idempotencyKey: eventKey,
      body: {
        kind: "expense",
        amount,
        title,
        transactionDate,
        categoryId,
        paymentMethod: "credit_card",
        paymentSourceId,
      },
    });
    assert.equal(response.status, 201, `來源事件「${eventKey}」建立支出「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const transactionId: string | undefined = response.body?.transactionId;
    assert.ok(transactionId, `來源事件「${eventKey}」的回應缺少 transactionId：${JSON.stringify(response.body)}`);
    const [transaction] = await query<{ kind: string; amount: number; title: string; transaction_date: string; version: number }>(
      `SELECT kind::text AS kind, amount, title, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionId],
    );
    assert.deepEqual(
      transaction,
      { kind: "expense", amount, title, transaction_date: transactionDate, version: 1 },
      `來源事件「${eventKey}」的支出未正確寫入 transactions`,
    );

    const [receipt] = await query<{
      channel: string;
      event_key: string;
      response_status: number;
      response_body: unknown;
      target_id: string | null;
    }>(
      `SELECT channel::text AS channel, event_key, response_status, response_body, target_id
         FROM source_event_receipts WHERE ledger_id = $1 AND channel = 'web' AND event_key = $2`,
      [user.ledgerId, eventKey],
    );
    assert.ok(receipt, `來源事件「${eventKey}」沒有寫入 source_event_receipts`);
    assert.deepEqual(
      { channel: receipt.channel, eventKey: receipt.event_key, status: receipt.response_status, body: receipt.response_body, targetId: receipt.target_id },
      { channel: "web", eventKey, status: response.status, body: response.body, targetId: transactionId },
      `來源事件「${eventKey}」的重送收據與首次回應不一致`,
    );

    this.sourceEventResponses[eventKey] = { status: response.status, body: response.body };
    this.transactions[title] = { id: transactionId, version: transaction.version };
  },
);

// T099 `其他入口代 "{使用者}" 以來源事件 "{事件}" 記下支出 "{項目}" {金額}，記帳日期 {日期}`
// 已有成功回執時驗證重送；若前次是暫時失敗，則以相同識別首次成功保存。
When(
  '其他入口代 {string} 以來源事件 {string} 記下支出 {string} {int}，記帳日期 {date}',
  async function (this: LedgerWorld, userName: string, eventKey: string, title: string, amount: number, transactionDate: string) {
    const user = await this.user(userName);
    const previousResponse = this.sourceEventResponses[eventKey];
    const faultState = await testEndpoint("GET", "fault").then((response) => response.json() as Promise<{ armed: boolean }>);
    const expectsTemporaryFailure = !previousResponse && faultState.armed;
    const transaction = this.transactions[title];
    if (previousResponse) assert.ok(transaction, `找不到來源事件「${eventKey}」已建立的收支「${title}」`);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "主要信用卡");

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    const [beforeCount] = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    const [beforeReceiptCount] = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM source_event_receipts WHERE ledger_id = $1 AND channel = 'web' AND event_key = $2`,
      [user.ledgerId, eventKey],
    );
    assert.equal(beforeReceiptCount.count, previousResponse ? 1 : 0, `來源事件「${eventKey}」請求前的回執數量不符`);
    this.lastResponse = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      idempotencyKey: eventKey,
      body: {
        kind: "expense",
        amount,
        title,
        transactionDate,
        categoryId,
        paymentMethod: "credit_card",
        paymentSourceId,
      },
    });

    if (expectsTemporaryFailure) {
      assert.equal(this.lastResponse.status, 503, `來源事件「${eventKey}」暫時失敗應回傳 503`);
      assert.equal(this.lastResponse.body?.error?.retryable, true, `來源事件「${eventKey}」暫時失敗應可重試`);
    } else if (previousResponse) {
      assert.equal(this.lastResponse.status, previousResponse.status, `來源事件「${eventKey}」重送狀態碼應相同`);
      assert.deepEqual(this.lastResponse.body, previousResponse.body, `來源事件「${eventKey}」重送回應本體應相同`);
      assert.equal(this.lastResponse.headers.get("idempotent-replayed"), "true", `來源事件「${eventKey}」重送應帶 Idempotent-Replayed: true`);
    } else {
      assert.equal(this.lastResponse.status, 201, `來源事件「${eventKey}」重試應成功（${JSON.stringify(this.lastResponse.body)}）`);
      assert.equal(this.lastResponse.headers.get("idempotent-replayed"), null, "首次成功保存不應標示重送");
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `來源事件「${eventKey}」重試回應缺少交易識別`);
      this.transactions[title] = { id: transactionId, version: this.lastResponse.body.version };
      this.sourceEventResponses[eventKey] = { status: this.lastResponse.status, body: this.lastResponse.body };
    }

    const [afterCount] = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM transactions WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.equal(afterCount.count, beforeCount.count + (previousResponse || expectsTemporaryFailure ? 0 : 1), `來源事件「${eventKey}」請求後交易筆數不符`);
    const [afterReceiptCount] = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM source_event_receipts WHERE ledger_id = $1 AND channel = 'web' AND event_key = $2`,
      [user.ledgerId, eventKey],
    );
    assert.equal(afterReceiptCount.count, previousResponse || expectsTemporaryFailure ? beforeReceiptCount.count : 1, `來源事件「${eventKey}」請求後回執筆數不符`);
    if (expectsTemporaryFailure || !transaction) return;
    const [stored] = await query<{ transaction_id: string; amount: number; title: string; transaction_date: string }>(
      `SELECT transaction_id, amount, title, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.deepEqual(
      stored && { transactionId: stored.transaction_id, amount: stored.amount, title: stored.title, transactionDate: stored.transaction_date },
      { transactionId: transaction.id, amount, title, transactionDate },
      `來源事件「${eventKey}」重送後原交易應維持不變`,
    );
  },
);

// T077 `"{使用者}" 記下支出 "{項目}" {金額}，記帳日期 {日期}，分類 "{分類}"`
// 金額轉成 JSON number，但不四捨五入或截斷小數；失敗時交易快照必須完全不變。
When(
  '{string} 記下支出 {string} {word}，記帳日期 {date}，分類 {string}',
  async function (
    this: LedgerWorld,
    userName: string,
    title: string,
    rawAmount: string,
    transactionDate: string,
    categoryName: string,
  ) {
    const amount = Number(rawAmount);
    assert.ok(Number.isFinite(amount), `支出金額不是有效數值：${rawAmount}`);

    const user = await this.user(userName);
    const [matchingCategory] = await query<{ category_id: string }>(
      `SELECT category_id FROM categories WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
      [user.ledgerId, categoryName],
    );
    const categoryId = matchingCategory?.category_id ?? (await ensureCategory(user.ledgerId, categoryName, "expense"));
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "現金");
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);

    this.lastResponse = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      body: {
        kind: "expense",
        amount,
        title,
        transactionDate,
        categoryId,
        paymentSourceId,
        paymentMethod: "cash",
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `新增支出「${title}」的回應缺少 transactionId：${JSON.stringify(this.lastResponse.body)}`);
      const [stored] = await query<{
        kind: string;
        amount: number;
        title: string;
        transaction_date: string;
        category_id: string;
        payment_source_id: string;
        payment_method: string;
        version: number;
      }>(
        `SELECT kind::text AS kind, amount, title, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
                category_id, payment_source_id, payment_method::text AS payment_method, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.deepEqual(
        stored,
        {
          kind: "expense",
          amount,
          title,
          transaction_date: transactionDate,
          category_id: categoryId,
          payment_source_id: paymentSourceId,
          payment_method: "cash",
          version: 1,
        },
        `支出「${title}」的權威資料不符`,
      );
      this.transactions[title] = { id: transactionId, version: stored.version };
    } else {
      assert.deepEqual(
        after.transactions,
        this.beforeSnapshot.transactions,
        `新增支出「${title}」失敗後 transactions 不應變動（${this.lastResponse.status}）`,
      );
    }
  },
);

// T078 `"{使用者}" 記下支出 "{項目}" {金額}，記帳日期 {日期}，付款來源 "{付款來源}"`
// 指定付款來源建立一般支出；成功時核對交易列，失敗時確認交易表與操作前相同。
When(
  '{string} 記下支出 {string} {int}，記帳日期 {date}，付款來源 {string}',
  async function (this: LedgerWorld, userName: string, title: string, amount: number, transactionDate: string, sourceName: string) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    const [source] = await query<{ source_type: string }>(
      `SELECT source_type::text AS source_type FROM payment_sources
       WHERE ledger_id = $1 AND payment_source_id = $2`,
      [user.ledgerId, paymentSourceId],
    );
    assert.ok(source, `找不到付款來源「${sourceName}」`);
    const paymentMethodByType: Record<string, string> = {
      cash: "cash",
      credit_card: "credit_card",
      bank_account: "bank_transfer",
      e_wallet: "line_pay",
      other: "other",
    };
    const paymentMethod = paymentMethodByType[source.source_type];
    assert.ok(paymentMethod, `付款來源「${sourceName}」的類型無法用於收支：${source.source_type}`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      body: {
        kind: "expense",
        amount,
        title,
        transactionDate,
        categoryId,
        paymentSourceId,
        paymentMethod,
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status === 201) {
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `新增支出「${title}」的回應缺少 transactionId：${JSON.stringify(this.lastResponse.body)}`);
      const [stored] = await query<{
        kind: string;
        amount: number;
        title: string;
        transaction_date: string;
        category_id: string;
        payment_source_id: string;
        payment_method: string;
        version: number;
      }>(
        `SELECT kind::text AS kind, amount, title, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
                category_id, payment_source_id, payment_method::text AS payment_method, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.deepEqual(
        stored,
        {
          kind: "expense",
          amount,
          title,
          transaction_date: transactionDate,
          category_id: categoryId,
          payment_source_id: paymentSourceId,
          payment_method: paymentMethod,
          version: 1,
        },
        `支出「${title}」的權威資料不符`,
      );
    } else {
      assert.deepEqual(
        after.transactions,
        this.beforeSnapshot.transactions,
        `新增支出「${title}」失敗後 transactions 不應變動（${this.lastResponse.status}）`,
      );
    }
  },
);

// T074 `來源事件 "{事件}" 前次因暫時無法保存而失敗`
// 以同一來源事件重送本例 When 的請求；確認暫時性失敗不留下交易或來源事件回執，並關閉故障注入。
Given('來源事件 {string} 前次因暫時無法保存而失敗', async function (this: LedgerWorld, eventKey: string) {
  const user = await this.user();
  const categoryId = await ensureCategory(user.ledgerId, "餐飲");
  const paymentSourceId = await ensurePaymentSource(user.ledgerId, "現金");
  const beforeTitle = await query<{ count: string }>(
    `SELECT count(*)::text AS count FROM transactions
     WHERE ledger_id = $1 AND title = $2 AND amount = $3 AND transaction_date = $4::date`,
    [user.ledgerId, "飲料", 80, "2026-11-12"],
  );

  const armed = await testEndpoint("PUT", "fault");
  assert.equal(armed.status, 200, "啟用來源事件暫時失敗注入應成功");
  assert.deepEqual(await armed.json(), { armed: true }, "測試伺服器應回報已啟用一次性故障注入");

  let responseStatus: number | undefined;
  try {
    const response = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      idempotencyKey: eventKey,
      body: {
        kind: "expense",
        amount: 80,
        title: "飲料",
        transactionDate: "2026-11-12",
        categoryId,
        paymentMethod: "cash",
        paymentSourceId,
      },
    });
    responseStatus = response.status;
    assert.equal(response.status, 503, `來源事件「${eventKey}」預期回傳 503，實際為 ${response.status}：${JSON.stringify(response.body)}`);
  } finally {
    const disarmed = await testEndpoint("DELETE", "fault");
    assert.equal(disarmed.status, 200, "關閉來源事件暫時失敗注入應成功");
  }

  assert.equal(responseStatus, 503, `來源事件「${eventKey}」未以暫時性失敗回應`);
  const [afterTitle] = await query<{ count: string }>(
    `SELECT count(*)::text AS count FROM transactions
     WHERE ledger_id = $1 AND title = $2 AND amount = $3 AND transaction_date = $4::date`,
    [user.ledgerId, "飲料", 80, "2026-11-12"],
  );
  assert.equal(afterTitle.count, beforeTitle[0]?.count ?? "0", "暫時性失敗不應新增飲料交易");

  const receipts = await query<{ receipt_id: string }>(
    `SELECT receipt_id FROM source_event_receipts
     WHERE ledger_id = $1 AND channel = 'web' AND event_key = $2`,
    [user.ledgerId, eventKey],
  );
  assert.equal(receipts.length, 0, `暫時性失敗不應建立來源事件「${eventKey}」回執`);
});

// T076 `手機讀到 "{項目}" 之後，電腦已把它改為 {金額}`
// 模擬手機先讀舊版本，再由電腦以最新版本改金額；保留舊版本供後續手機衝突情境使用。
Given(
  '手機讀到 {string} 之後，電腦已把它改為 {int}',
  async function (this: LedgerWorld, title: string, amount: number) {
    const user = await this.user();
    const transaction = this.transactions[title];
    assert.ok(transaction, `world.transactions 沒有「${title}」`);

    const phoneRead = await apiRequest("GET", `/transactions/${transaction.id}`, { cookie: user.cookie });
    assert.equal(phoneRead.status, 200, `手機讀取「${title}」失敗（${phoneRead.status}）：${JSON.stringify(phoneRead.body)}`);
    const phoneVersion: number | undefined = phoneRead.body?.version;
    assert.equal(typeof phoneVersion, "number", `「${title}」明細缺少版本：${JSON.stringify(phoneRead.body)}`);
    this.staleVersion[title] = phoneVersion!;

    const computerEdit = await apiRequest("PATCH", `/transactions/${transaction.id}`, {
      cookie: user.cookie,
      ifMatch: transaction.version,
      body: { amount },
    });
    assert.equal(
      computerEdit.status,
      200,
      `電腦修改「${title}」金額失敗（${computerEdit.status}）：${JSON.stringify(computerEdit.body)}`,
    );

    const [stored] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(stored, `資料庫找不到收支「${title}」`);
    assert.equal(stored.amount, amount, `電腦修改後「${title}」金額不符`);
    assert.ok(stored.version > phoneVersion!, `電腦修改後「${title}」版本應高於手機讀到的版本`);
    transaction.version = stored.version;
  },
);

// T079 `"{使用者}" 只輸入支出 "{項目}" {金額}，記帳日期 {日期}`
// 請求省略分類、付款管道與付款來源；成功後確認交易採用帳本預設分類及付款來源。
When(
  '{string} 只輸入支出 {string} {int}，記帳日期 {date}',
  async function (this: LedgerWorld, userName: string, title: string, amount: number, transactionDate: string) {
    const user = await this.user(userName);
    const [defaults] = await query<{
      default_category_id: string | null;
      default_payment_source_id: string | null;
      default_payment_method: string | null;
    }>(
      `SELECT default_category_id, default_payment_source_id,
              default_payment_method::text AS default_payment_method
         FROM ledgers WHERE ledger_id = $1`,
      [user.ledgerId],
    );
    assert.ok(defaults, `找不到「${userName}」的帳本`);
    assert.ok(defaults.default_category_id, `「${userName}」尚未設定預設分類`);
    assert.ok(defaults.default_payment_source_id, `「${userName}」尚未設定預設付款來源`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      body: { kind: "expense", amount, title, transactionDate },
    });

    const after = await takeSnapshot(user.ledgerId);
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `新增支出「${title}」的回應缺少 transactionId：${JSON.stringify(this.lastResponse.body)}`);
      const [stored] = await query<{
        amount: number;
        title: string;
        transaction_date: string;
        category_id: string;
        payment_source_id: string;
        payment_method: string;
        version: number;
      }>(
        `SELECT amount, title, to_char(transaction_date, 'YYYY-MM-DD') AS transaction_date,
                category_id, payment_source_id, payment_method::text AS payment_method, version
           FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
        [user.ledgerId, transactionId],
      );
      assert.ok(stored, `支出「${title}」未寫入 transactions`);
      assert.deepEqual(
        {
          amount: stored.amount,
          title: stored.title,
          transactionDate: stored.transaction_date,
          categoryId: stored.category_id,
          paymentSourceId: stored.payment_source_id,
          paymentMethod: stored.payment_method,
          version: stored.version,
        },
        {
          amount,
          title,
          transactionDate,
          categoryId: defaults.default_category_id,
          paymentSourceId: defaults.default_payment_source_id,
          paymentMethod: defaults.default_payment_method,
          version: 1,
        },
        `支出「${title}」未採用帳本預設分類與付款來源`,
      );
      this.transactions[title] = { id: transactionId, version: stored.version };
    } else {
      assert.deepEqual(
        after.transactions,
        this.beforeSnapshot.transactions,
        `新增支出「${title}」失敗後帳本收支不應改變（${this.lastResponse.status}）`,
      );
    }
  },
);

// T081 `"{使用者}" 記下一筆沒有填 "{欄位}" 的支出`
// 用其餘預設必填欄位送出 POST /transactions，刻意省略指定欄位；操作前後帳本收支必須不變。
When(
  '{string} 記下一筆沒有填 {string} 的支出',
  async function (this: LedgerWorld, userName: string, missingField: string) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, "現金");
    const body: Record<string, unknown> = {
      kind: "expense",
      amount: 200,
      title: "午餐",
      transactionDate: "2026-10-12",
      categoryId,
      paymentSourceId,
      paymentMethod: "cash",
    };
    const fieldByName: Record<string, string> = {
      項目: "title",
      金額: "amount",
      記帳日期: "transactionDate",
    };
    const field = fieldByName[missingField];
    assert.ok(field, `不支援缺少的必填欄位「${missingField}」`);
    delete body[field];

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/transactions", {
      cookie: user.cookie,
      body,
    });
    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(
      after,
      this.beforeSnapshot,
      `缺少「${missingField}」時帳本內容不應改變（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );
  },
);

// T082 `"{使用者}" 修改一筆不存在的收支`
// 以隨機識別碼 PATCH 不存在的交易，帶 If-Match 1 與金額 100；帳本內容不得改變。
When("{string} 修改一筆不存在的收支", async function (this: LedgerWorld, userName: string) {
  const { randomUUID } = await import("node:crypto");
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("PATCH", `/transactions/${randomUUID()}`, {
    cookie: user.cookie,
    ifMatch: 1,
    body: { amount: 100 },
  });

  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(
    after,
    this.beforeSnapshot,
    `修改不存在的收支後帳本內容不應改變（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
  );
});

// T083 `"{使用者}" 把 "{項目}" 的金額改為 {金額}`
// 以目前版本修改金額；他人代付同步往來原始金額，遭拒時交易與往來維持原狀。
When(
  '{string} 把 {string} 的金額改為 {amount}',
  async function (this: LedgerWorld, userName: string, title: string, amount: number) {
    const user = await this.user(userName);
    const transactionRef = this.transactions[title];
    assert.ok(transactionRef, `world.transactions 沒有「${title}」`);

    const [beforeTransaction] = await query<{
      transaction_id: string;
      kind: string;
      amount: number;
      version: number;
    }>(
      `SELECT transaction_id, kind::text AS kind, amount, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    assert.ok(beforeTransaction, `資料庫找不到收支「${title}」`);

    const beforeDebts = await query<{
      debt_id: string;
      direction: string;
      original_amount: number;
      version: number;
    }>(
      `SELECT debt_id, direction::text AS direction, original_amount, version
         FROM debts WHERE ledger_id = $1 AND source_transaction_id = $2 ORDER BY debt_id`,
      [user.ledgerId, transactionRef.id],
    );
    const beforeDebtValues = beforeDebts.map((debt) => ({
      debtId: debt.debt_id,
      direction: debt.direction,
      originalAmount: debt.original_amount,
      version: debt.version,
    }));

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("PATCH", `/transactions/${transactionRef.id}`, {
      cookie: user.cookie,
      ifMatch: beforeTransaction.version,
      body: { amount },
    });

    const [afterTransaction] = await query<{
      transaction_id: string;
      kind: string;
      amount: number;
      version: number;
    }>(
      `SELECT transaction_id, kind::text AS kind, amount, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transactionRef.id],
    );
    const afterDebts = await query<{
      debt_id: string;
      direction: string;
      original_amount: number;
      version: number;
    }>(
      `SELECT debt_id, direction::text AS direction, original_amount, version
         FROM debts WHERE ledger_id = $1 AND source_transaction_id = $2 ORDER BY debt_id`,
      [user.ledgerId, transactionRef.id],
    );

    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.ok(afterTransaction, `修改後找不到收支「${title}」`);
      assert.equal(afterTransaction.amount, amount, `收支「${title}」金額未更新`);
      assert.ok(afterTransaction.version > beforeTransaction.version, `收支「${title}」版本應遞增`);
      if (beforeTransaction.kind === "paid_by_other") {
        assert.ok(afterDebts.length > 0, `他人代付「${title}」沒有對應往來`);
        assert.ok(
          afterDebts.every((debt) => debt.original_amount === amount),
          `他人代付「${title}」的往來原始金額應同步為 ${amount}`,
        );
      }
      transactionRef.version = afterTransaction.version;
    } else {
      assert.deepEqual(
        afterTransaction,
        beforeTransaction,
        `修改「${title}」遭拒後收支應維持原狀（${this.lastResponse.status}）`,
      );
      assert.deepEqual(
        afterDebts.map((debt) => ({
          debtId: debt.debt_id,
          direction: debt.direction,
          originalAmount: debt.original_amount,
          version: debt.version,
        })),
        beforeDebtValues,
        `修改「${title}」遭拒後往來應維持原狀（${this.lastResponse.status}）`,
      );
    }
  },
);

// T090 `"{使用者}" 以另一位新對象 "{對象}" 記下代墊付款 "{項目}" 付款合計 {金額}，自己分攤 {自己分攤}`
// 使用 newName 而非既有 counterpartyId，確保同名者新增為獨立對象。
When(
  '{string} 以另一位新對象 {string} 記下代墊付款 {string} 付款合計 {int}，自己分攤 {int}',
  async function (
    this: LedgerWorld,
    userName: string,
    counterpartyName: string,
    title: string,
    paymentTotal: number,
    selfShare: number,
  ) {
    const user = await this.user(userName);
    const existingCounterparties = await query<{ counterparty_id: string }>(
      `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at`,
      [user.ledgerId, counterpartyName],
    );
    assert.ok(existingCounterparties.length > 0, `預期已有名為「${counterpartyName}」的對象`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/split-payments", {
      cookie: user.cookie,
      body: {
        paymentTotal,
        selfShare,
        shares: [{ counterparty: { newName: counterpartyName }, amount: paymentTotal - selfShare }],
        title,
        transactionDate: "2026-11-25",
      },
    });

    if (this.lastResponse.status === 201) {
      const transactionId: string | undefined = this.lastResponse.body?.transactionId;
      assert.ok(transactionId, `記下代墊付款「${title}」的回應缺少 transactionId`);
      const afterCounterparties = await query<{ counterparty_id: string }>(
        `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at`,
        [user.ledgerId, counterpartyName],
      );
      assert.equal(
        afterCounterparties.length,
        existingCounterparties.length + 1,
        `以新名稱送出後應新增一位同名對象「${counterpartyName}」`,
      );
      const oldIds = new Set(existingCounterparties.map((row) => row.counterparty_id));
      const [createdCounterparty] = afterCounterparties.filter((row) => !oldIds.has(row.counterparty_id));
      assert.ok(createdCounterparty, `找不到新建的同名對象「${counterpartyName}」`);

      const [debt] = await query<{
        counterparty_id: string;
        direction: string;
        original_amount: number;
        source_transaction_id: string | null;
      }>(
        `SELECT counterparty_id, direction::text AS direction, original_amount, source_transaction_id
           FROM debts WHERE ledger_id = $1 AND source_transaction_id = $2 AND counterparty_id = $3`,
        [user.ledgerId, transactionId, createdCounterparty.counterparty_id],
      );
      assert.deepEqual(
        debt && {
          counterpartyId: debt.counterparty_id,
          direction: debt.direction,
          originalAmount: debt.original_amount,
          sourceTransactionId: debt.source_transaction_id,
        },
        {
          counterpartyId: createdCounterparty.counterparty_id,
          direction: "advanced",
          originalAmount: paymentTotal - selfShare,
          sourceTransactionId: transactionId,
        },
        `代墊往來應掛在新建的「${counterpartyName}」對象下`,
      );
      this.counterparties[`${counterpartyName}（第 2 位）`] = { id: createdCounterparty.counterparty_id };
    } else {
      const after = await takeSnapshot(user.ledgerId);
      assert.deepEqual(after, this.beforeSnapshot, `新增同名代墊對象失敗後帳本內容應維持原狀（${this.lastResponse.status}）`);
    }
  },
);

// T094 `"{使用者}" 查看 "{項目}" 的明細`
// 查詢前取帳本快照，呼叫 GET /transactions/{id}，並將回應寫入 world.lastResponse。
When("{string} 查看 {string} 的明細", async function (this: LedgerWorld, userName: string, title: string) {
  const user = await this.user(userName);
  const transaction = this.transactions[title];
  assert.ok(transaction, `找不到收支「${title}」`);

  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", `/transactions/${transaction.id}`, { cookie: user.cookie });
});

// T097 `"{使用者}" 在手機以讀到的版本把 "{項目}" 改為 {金額}`
// 以手機先前讀到的 If-Match 版本送出修改；版本衝突時不得覆寫電腦的內容。
When(
  '{string} 在手機以讀到的版本把 {string} 改為 {int}',
  async function (this: LedgerWorld, userName: string, title: string, amount: number) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到收支「${title}」`);
    const staleVersion = this.staleVersion[title];
    assert.equal(typeof staleVersion, "number", `沒有保存手機讀到「${title}」的舊版本`);

    const [before] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(before, `資料庫找不到收支「${title}」`);
    assert.ok(before.version > staleVersion, `「${title}」的目前版本應已高於手機版本 ${staleVersion}`);

    this.lastResponse = await apiRequest("PATCH", `/transactions/${transaction.id}`, {
      cookie: user.cookie,
      ifMatch: staleVersion,
      body: { amount },
    });
    assert.equal(
      this.lastResponse.status,
      409,
      `以手機舊版本修改「${title}」應回 VERSION_CONFLICT，實際為 ${this.lastResponse.status}：${JSON.stringify(this.lastResponse.body)}`,
    );
    assert.equal(this.lastResponse.body?.error?.code, "VERSION_CONFLICT", `回應錯誤碼不符：${JSON.stringify(this.lastResponse.body)}`);

    const [after] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.deepEqual(
      after,
      before,
      `手機以舊版本修改「${title}」後，電腦目前的金額與版本不得被覆寫`,
    );
    this.transactions[title] = { ...transaction, version: after.version };
  },
);

// T098 `"{使用者}" 在手機重新讀取 "{項目}"`
// 重新讀取交易明細，將內容與 ETag 一併保留在 world.lastResponse。
When(
  '{string} 在手機重新讀取 {string}',
  async function (this: LedgerWorld, userName: string, title: string) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到收支「${title}」`);

    this.lastResponse = await apiRequest("GET", `/transactions/${transaction.id}`, { cookie: user.cookie });
    assert.equal(
      this.lastResponse.status,
      200,
      `手機重新讀取「${title}」失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );
  },
);

// T100 `其他入口代 "{使用者}" 送出撤銷要求但沒有指定目標紀錄`
// 將空白 transactionId 編碼為 %20 呼叫 DELETE；權威狀態不得改變，回應寫入 world.lastResponse。
When('其他入口代 {string} 送出撤銷要求但沒有指定目標紀錄', async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest('DELETE', '/transactions/%20', { cookie: user.cookie });

  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(after, this.beforeSnapshot, '未指定撤銷目標時帳本內容不得改變');
});

// T095 `"{使用者}" 查看一筆不存在的收支明細`
// 以隨機識別碼呼叫 GET /transactions/{id}，送出前取帳本快照，回應寫入 world.lastResponse。
When("{string} 查看一筆不存在的收支明細", async function (this: LedgerWorld, userName: string) {
  const { randomUUID } = await import("node:crypto");
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", `/transactions/${randomUUID()}`, { cookie: user.cookie });

  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(after, this.beforeSnapshot, "查詢不存在的收支明細不得改變帳本狀態");
  assert.equal(this.lastResponse.body?.transactionId, undefined, "不存在的收支明細回應不得洩漏交易識別");
  assert.equal(this.lastResponse.body?.title, undefined, "不存在的收支明細回應不得洩漏交易項目");
  assert.equal(this.lastResponse.body?.amount, undefined, "不存在的收支明細回應不得洩漏交易金額");
});

// T096 `使用者 "{使用者}" 嘗試查看 "{擁有者}" 的 "{項目}"`
// 以另一位使用者的 session 讀取擁有者交易，並確認查詢沒有改變請求者帳本。
When('使用者 {string} 嘗試查看 {string} 的 {string}', async function (
  this: LedgerWorld,
  userName: string,
  ownerName: string,
  title: string,
) {
  const user = await this.user(userName);
  const owner = await this.user(ownerName);
  const transaction = this.transactions[title];
  assert.ok(transaction, `找不到收支「${title}」`);
  assert.notEqual(user.userId, owner.userId, '此情境必須以不同使用者的帳本測試存取權');

  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest('GET', `/transactions/${transaction.id}`, { cookie: user.cookie });

  const after = await takeSnapshot(user.ledgerId);
  assert.deepEqual(after, this.beforeSnapshot, '嘗試查看他人收支明細不得改變請求者帳本');
});

// T101 `"{項目}" 記有新增時間與修改時間`
// 建立回應必須含 ISO 8601 UTC timestamps；剛建立時權威時間戳相等。
Then('{string} 記有新增時間與修改時間', async function (this: LedgerWorld, title: string) {
  const transaction = this.transactions[title];
  assert.ok(transaction, `找不到剛建立的收支「${title}」`);
  assert.ok(this.lastResponse, `找不到建立收支「${title}」的回應`);

  const { createdAt, updatedAt } = this.lastResponse.body ?? {};
  for (const [field, value] of Object.entries({ createdAt, updatedAt })) {
    assert.equal(typeof value, "string", `建立回應缺少 ${field}：${JSON.stringify(this.lastResponse.body)}`);
    assert.match(value as string, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, `${field} 必須是 ISO 8601 UTC`);
    assert.ok(Number.isFinite(Date.parse(value as string)), `${field} 不是有效時間`);
  }

  const [stored] = await query<{ created_at: Date | null; updated_at: Date | null }>(
    `SELECT created_at, updated_at FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
    [(await this.user()).ledgerId, transaction.id],
  );
  assert.ok(stored?.created_at, `收支「${title}」的 created_at 不得為 null`);
  assert.ok(stored?.updated_at, `收支「${title}」的 updated_at 不得為 null`);
  assert.equal(stored.created_at.getTime(), stored.updated_at.getTime(), `剛建立的收支「${title}」兩個時間戳應相等`);
});

// T102 `明細中的代墊分攤如下：`
// 回應 shares 逐列符合 DataTable，並由 debts、settlements 與退款抵減重算已還及剩餘。
Then('明細中的代墊分攤如下：', async function (this: LedgerWorld, table: DataTable) {
  assert.ok(this.lastResponse, '找不到交易明細回應');
  assert.equal(this.lastResponse.status, 200, `讀取交易明細失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`);

  const expected = table.hashes().map((row) => ({
    counterparty: row['對象'],
    amount: parseAmount(row['分攤']),
    settledAmount: parseAmount(row['已還']),
    remainingAmount: parseAmount(row['剩餘']),
  }));
  const shares = this.lastResponse.body?.shares as Array<{
    counterparty?: { name?: string };
    amount: number;
    settledAmount: number;
    remainingAmount: number;
  }> | undefined;
  assert.ok(Array.isArray(shares), `交易明細缺少 shares：${JSON.stringify(this.lastResponse.body)}`);
  assert.deepEqual(
    shares.map((share) => ({
      counterparty: share.counterparty?.name,
      amount: share.amount,
      settledAmount: share.settledAmount,
      remainingAmount: share.remainingAmount,
    })),
    expected,
    '交易明細 shares 應逐列符合 DataTable',
  );

  const transactionId: string | undefined = this.lastResponse.body?.transactionId;
  assert.ok(transactionId, '交易明細缺少 transactionId');
  const user = await this.user();
  const debts = await query<{
    debt_id: string;
    name: string;
    original_amount: number;
    settled_amount: number;
    remaining_amount: number;
    created_at: Date;
    transaction_created_at: Date;
  }>(
    `SELECT d.debt_id, c.name, d.original_amount, d.created_at,
            (SELECT t.created_at FROM transactions t WHERE t.transaction_id = d.source_transaction_id) AS transaction_created_at,
            COALESCE((SELECT SUM(s.amount) FROM settlements s WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
            (d.original_amount
              - COALESCE((SELECT SUM(s.amount) FROM settlements s WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)
              - COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0))::int AS remaining_amount
       FROM debts d
       JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
      WHERE d.ledger_id = $1 AND d.source_transaction_id = $2 AND d.direction = 'advanced'
      ORDER BY d.created_at, d.debt_id`,
    [user.ledgerId, transactionId],
  );
  assert.equal(debts.length, expected.length, '代墊往來筆數應與分攤表列數相同');
  // 順序由建立時間決定；時間相同時資料庫可能剛好排對，所以直接檢查時間不重複。
  assert.equal(new Set(debts.map((debt) => debt.created_at.getTime())).size, debts.length, '各分攤的建立時間不可相同，否則順序不固定');
  assert.ok(debts.every((debt) => debt.created_at > debt.transaction_created_at), '分攤的建立時間要晚於代墊付款，否則所有紀錄裡的先後不固定');
  assert.deepEqual(
    debts.map((debt) => ({
      counterparty: debt.name,
      amount: debt.original_amount,
      settledAmount: debt.settled_amount,
      remainingAmount: debt.remaining_amount,
    })).sort((left, right) => left.counterparty.localeCompare(right.counterparty)),
    expected.slice().sort((left, right) => left.counterparty.localeCompare(right.counterparty)),
    '各對象往來的結清合計與剩餘應由 debts、settlements 和退款抵減重算一致',
  );
});

// T103 `明細中每個代墊分攤都連到該對象由 "{項目}" 產生的往來`
// 每個 shares[].debtId 都可由 GET /debts/{debtId} 取得，且來源交易與對象一致；資料庫外鍵亦指向該交易。
Then('明細中每個代墊分攤都連到該對象由 {string} 產生的往來', async function (this: LedgerWorld, title: string) {
  assert.ok(this.lastResponse, '找不到交易明細回應');
  assert.equal(this.lastResponse.status, 200, `讀取交易明細失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`);

  const transactionId: string | undefined = this.lastResponse.body?.transactionId;
  const shares = this.lastResponse.body?.shares;
  assert.ok(transactionId, `交易明細「${title}」缺少 transactionId`);
  assert.ok(Array.isArray(shares), `交易明細「${title}」缺少 shares`);
  assert.ok(shares.length > 0, `交易明細「${title}」應包含至少一個對象分攤`);

  const user = await this.user();
  for (const share of shares) {
    const debtId: string | undefined = share.debtId;
    const counterpartyId: string | undefined = share.counterparty?.counterpartyId;
    const counterpartyName: string | undefined = share.counterparty?.name;
    assert.ok(debtId, `「${title}」中「${counterpartyName ?? "(未知對象)"}」分攤缺少 debtId`);
    assert.ok(counterpartyId && counterpartyName, `「${title}」分攤缺少對象識別或名稱`);

    const debtResponse = await apiRequest("GET", `/debts/${debtId}`, { cookie: user.cookie });
    assert.equal(debtResponse.status, 200, `無法以分攤 debtId 取得往來（${debtId}）：${JSON.stringify(debtResponse.body)}`);
    assert.equal(
      debtResponse.body?.sourceTransactionId,
      transactionId,
      `往來「${debtId}」的 sourceTransactionId 應指向交易「${title}」`,
    );
    assert.equal(
      debtResponse.body?.counterparty?.counterpartyId,
      counterpartyId,
      `往來「${debtId}」的對象識別應與「${counterpartyName}」分攤一致`,
    );
    assert.equal(
      debtResponse.body?.counterparty?.name,
      counterpartyName,
      `往來「${debtId}」的對象名稱應與分攤一致`,
    );

    const [stored] = await query<{ source_transaction_id: string | null; counterparty_id: string }>(
      `SELECT source_transaction_id, counterparty_id
         FROM debts
        WHERE ledger_id = $1 AND debt_id = $2 AND direction = 'advanced'`,
      [user.ledgerId, debtId],
    );
    assert.ok(stored, `資料庫找不到代墊往來「${debtId}」`);
    assert.equal(stored.source_transaction_id, transactionId, `資料庫往來「${debtId}」未連到交易「${title}」`);
    assert.equal(stored.counterparty_id, counterpartyId, `資料庫往來「${debtId}」的對象與分攤不一致`);
  }
});

// T104 `明細中的退款清單如下：`
// 回應退款依日期排序後與 DataTable 一致，並與原交易在 refunds 的權威列一致。
Then('明細中的退款清單如下：', async function (this: LedgerWorld, table: DataTable) {
  assert.ok(this.lastResponse, '找不到交易明細回應');
  assert.equal(this.lastResponse.status, 200, `讀取交易明細失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`);

  const transactionId: string | undefined = this.lastResponse.body?.transactionId;
  assert.ok(transactionId, '交易明細缺少 transactionId');
  const expected = table.hashes()
    .map((row) => ({ refundDate: parseDate(row['退款日期'] ?? ''), amount: parseAmount(row['金額'] ?? '') }))
    .sort((left, right) => left.refundDate.localeCompare(right.refundDate));
  const responseRefunds = this.lastResponse.body?.refunds as Array<{
    refundDate: string;
    amount: number;
  }> | undefined;
  assert.ok(Array.isArray(responseRefunds), `交易明細缺少 refunds：${JSON.stringify(this.lastResponse.body)}`);
  const presented = responseRefunds
    .map((refund) => ({ refundDate: String(refund.refundDate).slice(0, 10), amount: refund.amount }))
    .sort((left: { refundDate: string }, right: { refundDate: string }) => left.refundDate.localeCompare(right.refundDate));
  assert.deepEqual(presented, expected, '交易明細退款依日期排序後應逐列符合 DataTable');

  const user = await this.user();
  const stored = await query<{ refund_date: Date | string; amount: number }>(
    `SELECT refund_date, amount FROM refunds
      WHERE ledger_id = $1 AND transaction_id = $2
      ORDER BY refund_date, refund_id`,
    [user.ledgerId, transactionId],
  );
  const authoritative = stored
    .map((refund) => ({
      refundDate: refund.refund_date instanceof Date ? refund.refund_date.toISOString().slice(0, 10) : String(refund.refund_date).slice(0, 10),
      amount: refund.amount,
    }))
    .sort((left, right) => left.refundDate.localeCompare(right.refundDate));
  assert.deepEqual(authoritative, expected, '資料庫 refunds 中該交易的退款列應逐列符合 DataTable');
});

// T105 `讀到的 "{項目}" 金額為 {金額}、版本為 {版本}`
// 回應 amount/version 與 ETag 一致，並與 transactions 權威列相同。
Then('讀到的 {string} 金額為 {int}、版本為 {int}', async function (
  this: LedgerWorld,
  title: string,
  amount: number,
  version: number,
) {
  const transaction = this.transactions[title];
  assert.ok(transaction, `找不到收支「${title}」`);
  assert.ok(this.lastResponse, `找不到「${title}」的讀取回應`);
  assert.equal(this.lastResponse.status, 200, `讀取「${title}」失敗（${this.lastResponse.status}）`);
  assert.equal(this.lastResponse.body?.amount, amount, `回應金額應為 ${amount}`);
  assert.equal(this.lastResponse.body?.version, version, `回應版本應為 ${version}`);
  assert.equal(this.lastResponse.headers.get('etag'), `"${version}"`, `ETag 應與版本 ${version} 一致`);

  const user = await this.user();
  const [stored] = await query<{ amount: number; version: number }>(
    `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
    [user.ledgerId, transaction.id],
  );
  assert.deepEqual(stored, { amount, version }, `transactions 權威狀態應為金額 ${amount}、版本 ${version}`);
});

// T106 `回覆與來源事件 "{事件}" 前次的結果相同`
// 比對重送回應、冪等重送標頭，並確認來源事件收據仍只有一列。
Then('回覆與來源事件 {string} 前次的結果相同', async function (this: LedgerWorld, eventKey: string) {
  const previous = this.sourceEventResponses[eventKey];
  assert.ok(previous, `找不到來源事件「${eventKey}」的首次回應`);
  assert.ok(this.lastResponse, `找不到來源事件「${eventKey}」的重送回應`);
  assert.equal(this.lastResponse.status, previous.status, '重送回應狀態碼應與首次結果相同');
  assert.deepEqual(this.lastResponse.body, previous.body, '重送回應本體應與首次結果相同');
  assert.equal(this.lastResponse.headers.get('idempotent-replayed'), 'true', '重送回應應標示 Idempotent-Replayed: true');

  const user = await this.user();
  const [receiptCount] = await query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM source_event_receipts
      WHERE ledger_id = $1 AND channel = 'web' AND event_key = $2`,
    [user.ledgerId, eventKey],
  );
  assert.equal(receiptCount.count, 1, `來源事件「${eventKey}」的 source_event_receipts 應仍只有一列`);
});

// T107 `這次失敗標示為可重試`
// 確認暫時性失敗回傳 503 / retryable=true，且失敗事件沒有留下重送收據。
Then('這次失敗標示為可重試', async function (this: LedgerWorld) {
  assert.ok(this.lastResponse, '找不到此次暫時失敗的 API 回應');
  assert.equal(this.lastResponse.status, 503, `暫時失敗應回傳 503，實際為 ${this.lastResponse.status}`);
  assert.equal(this.lastResponse.body?.error?.retryable, true, '暫時失敗回應應標示 error.retryable = true');

  const user = await this.user();
  const [receiptCount] = await query<{ count: number }>(
    `SELECT count(*)::int AS count
       FROM source_event_receipts
      WHERE ledger_id = $1 AND channel = 'web' AND event_key = 'evt-002'`,
    [user.ledgerId],
  );
  assert.equal(receiptCount.count, 0, '暫時失敗的來源事件 evt-002 不應保留 source_event_receipts');
});

// 往來與代墊的來源事件：Given 保存首次回應，When 只送一次，由 Then 比對是否重播。
async function sendLoanEvent(world: LedgerWorld, userName: string, eventKey: string, name: string, amount: number, occurredOn: string) {
  const user = await world.user(userName);
  return apiRequest("POST", "/debts", {
    cookie: user.cookie,
    idempotencyKey: eventKey,
    body: { counterparty: { newName: name }, direction: "lent", originalAmount: amount, occurredOn },
  });
}

async function sendSplitEvent(world: LedgerWorld, userName: string, eventKey: string, title: string, total: number, selfShare: number, name: string, share: number, transactionDate: string) {
  const user = await world.user(userName);
  return apiRequest("POST", "/split-payments", {
    cookie: user.cookie,
    idempotencyKey: eventKey,
    body: {
      title, paymentTotal: total, selfShare, transactionDate,
      shares: [{ counterparty: { newName: name }, amount: share }],
      categoryId: await ensureCategory(user.ledgerId, "餐飲", "expense"),
      paymentMethod: "credit_card",
      paymentSourceId: await ensurePaymentSource(user.ledgerId, "主要信用卡"),
    },
  });
}

async function sendPaidByOtherEvent(world: LedgerWorld, userName: string, eventKey: string, name: string, title: string, amount: number, transactionDate: string) {
  const user = await world.user(userName);
  return apiRequest("POST", "/paid-by-other", {
    cookie: user.cookie,
    idempotencyKey: eventKey,
    body: { payer: { newName: name }, amount, title, transactionDate, categoryId: await ensureCategory(user.ledgerId, "餐飲", "expense") },
  });
}

function rememberEvent(world: LedgerWorld, eventKey: string, response: { status: number; body: unknown }) {
  assert.equal(response.status, 201, `來源事件「${eventKey}」首次應成功：${JSON.stringify(response.body)}`);
  world.sourceEventResponses[eventKey] = { status: response.status, body: response.body };
}

Given("其他入口已代 {string} 以來源事件 {string} 記下借給 {string} {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, amount: number, date: string) {
  rememberEvent(this, eventKey, await sendLoanEvent(this, userName, eventKey, name, amount, date));
});
When("其他入口代 {string} 以來源事件 {string} 記下借給 {string} {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, amount: number, date: string) {
  this.lastResponse = await sendLoanEvent(this, userName, eventKey, name, amount, date);
});
Given("其他入口已代 {string} 以來源事件 {string} 記下代墊付款 {string} {amount}，自己 {amount}、{string} {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, title: string, total: number, selfShare: number, name: string, share: number, date: string) {
  rememberEvent(this, eventKey, await sendSplitEvent(this, userName, eventKey, title, total, selfShare, name, share, date));
});
When("其他入口代 {string} 以來源事件 {string} 記下代墊付款 {string} {amount}，自己 {amount}、{string} {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, title: string, total: number, selfShare: number, name: string, share: number, date: string) {
  this.lastResponse = await sendSplitEvent(this, userName, eventKey, title, total, selfShare, name, share, date);
});
Given("其他入口已代 {string} 以來源事件 {string} 記下 {string} 代付 {string} {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, title: string, amount: number, date: string) {
  rememberEvent(this, eventKey, await sendPaidByOtherEvent(this, userName, eventKey, name, title, amount, date));
});
When("其他入口代 {string} 以來源事件 {string} 記下 {string} 代付 {string} {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, title: string, amount: number, date: string) {
  this.lastResponse = await sendPaidByOtherEvent(this, userName, eventKey, name, title, amount, date);
});

Then("帳上共有 {int} 筆往來與 {int} 位對象", async function (this: LedgerWorld, debtCount: number, counterpartyCount: number) {
  const user = await this.user();
  const [debts] = await query<{ count: number }>("SELECT count(*)::int AS count FROM debts WHERE ledger_id = $1", [user.ledgerId]);
  const [counterparties] = await query<{ count: number }>("SELECT count(*)::int AS count FROM counterparties WHERE ledger_id = $1", [user.ledgerId]);
  assert.equal(debts.count, debtCount, "往來筆數不符");
  assert.equal(counterparties.count, counterpartyCount, "對象數量不符");
});

async function loanDebtId(ledgerId: string, name: string) {
  const [debt] = await query<{ debt_id: string; original_amount: number }>(
    `SELECT d.debt_id, d.original_amount FROM debts d JOIN counterparties c ON c.counterparty_id = d.counterparty_id
      WHERE d.ledger_id = $1 AND c.name = $2 AND d.direction = 'lent'`,
    [ledgerId, name],
  );
  assert.ok(debt, `找不到「${name}」的借出`);
  return debt;
}

async function sendSettlementEvent(world: LedgerWorld, userName: string, eventKey: string, name: string, amount: number, settledOn: string) {
  const user = await world.user(userName);
  const debt = await loanDebtId(user.ledgerId, name);
  return apiRequest("POST", `/debts/${debt.debt_id}/settlements`, { cookie: user.cookie, idempotencyKey: eventKey, body: { amount, settledOn } });
}

async function sendRefundEvent(world: LedgerWorld, userName: string, eventKey: string, title: string, amount: number, refundDate: string) {
  const user = await world.user(userName);
  const [transaction] = await query<{ transaction_id: string }>("SELECT transaction_id FROM transactions WHERE ledger_id = $1 AND title = $2", [user.ledgerId, title]);
  assert.ok(transaction, `找不到「${title}」`);
  return apiRequest("POST", `/transactions/${transaction.transaction_id}/refunds`, { cookie: user.cookie, idempotencyKey: eventKey, body: { amount, refundDate } });
}

Given("其他入口已代 {string} 以來源事件 {string} 對 {string} 那筆借出收回 {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, amount: number, date: string) {
  rememberEvent(this, eventKey, await sendSettlementEvent(this, userName, eventKey, name, amount, date));
});
When("其他入口代 {string} 以來源事件 {string} 對 {string} 那筆借出收回 {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, name: string, amount: number, date: string) {
  this.lastResponse = await sendSettlementEvent(this, userName, eventKey, name, amount, date);
});
Given("其他入口已代 {string} 以來源事件 {string} 對 {string} 記下退款 {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, title: string, amount: number, date: string) {
  rememberEvent(this, eventKey, await sendRefundEvent(this, userName, eventKey, title, amount, date));
});
When("其他入口代 {string} 以來源事件 {string} 對 {string} 記下退款 {amount}，日期 {date}", async function (this: LedgerWorld, userName: string, eventKey: string, title: string, amount: number, date: string) {
  this.lastResponse = await sendRefundEvent(this, userName, eventKey, title, amount, date);
});

Then("{string} 那筆借出共有 {int} 筆結清，剩餘 {amount}", async function (this: LedgerWorld, name: string, count: number, remaining: number) {
  const user = await this.user();
  const debt = await loanDebtId(user.ledgerId, name);
  const [settlements] = await query<{ count: number; total: number }>(
    "SELECT count(*)::int AS count, coalesce(sum(amount), 0)::int AS total FROM settlements WHERE ledger_id = $1 AND debt_id = $2",
    [user.ledgerId, debt.debt_id],
  );
  assert.equal(settlements.count, count, "結清筆數不符");
  assert.equal(debt.original_amount - settlements.total, remaining, "剩餘金額不符");
});

Then("{string} 共有 {int} 筆退款", async function (this: LedgerWorld, title: string, count: number) {
  const user = await this.user();
  const [refunds] = await query<{ count: number }>(
    "SELECT count(*)::int AS count FROM refunds r JOIN transactions t ON t.transaction_id = r.transaction_id WHERE r.ledger_id = $1 AND t.title = $2",
    [user.ledgerId, title],
  );
  assert.equal(refunds.count, count, "退款筆數不符");
});

// ───────────── 商家（收支/dsl.md「商家」） ─────────────

/** 句中項目對應的收支：先看 world.transactions，沒有時取帳上唯一同名的收支。 */
async function transactionByTitle(world: LedgerWorld, ledgerId: string, title: string) {
  const known = world.transactions[title]?.id;
  const rows = await query<{ transaction_id: string; version: number }>(
    known
      ? `SELECT transaction_id, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`
      : `SELECT transaction_id, version FROM transactions WHERE ledger_id = $1 AND title = $2`,
    [ledgerId, known ?? title],
  );
  assert.equal(rows.length, 1, `帳上名為「${title}」的收支應恰有一筆，實際 ${rows.length} 筆`);
  return rows[0];
}

async function patchMerchant(world: LedgerWorld, userName: string, title: string, merchant: string | null) {
  const user = await world.user(userName);
  const target = await transactionByTitle(world, user.ledgerId, title);
  world.beforeSnapshot = await takeSnapshot(user.ledgerId);
  world.lastResponse = await apiRequest("PATCH", `/transactions/${target.transaction_id}`, {
    cookie: user.cookie,
    ifMatch: target.version,
    body: { merchant },
  });
  const [stored] = await query<{ merchant: string | null; version: number }>(
    `SELECT merchant, version FROM transactions WHERE transaction_id = $1`,
    [target.transaction_id],
  );
  if (world.lastResponse.status === 200) {
    assert.equal(stored.merchant, merchant, `「${title}」的 transactions.merchant 應為 ${merchant}`);
    assert.equal(stored.version, target.version + 1, `「${title}」修改商家後版本應遞增`);
    world.transactions[title] = { id: target.transaction_id, version: stored.version };
  } else {
    assert.equal(stored.version, target.version, `「${title}」修改失敗時版本不應改變`);
  }
}

// `"{使用者}" 記下支出 "{項目}" {金額}，商家 "{商家}"，記帳日期 {日期}`
When(
  "{string} 記下支出 {string} {amount}，商家 {string}，記帳日期 {date}",
  async function (this: LedgerWorld, userName: string, title: string, amount: number, merchant: string, transactionDate: string) {
    const user = await this.user(userName);
    const body = {
      kind: "expense", amount, title, merchant, transactionDate,
      categoryId: await ensureCategory(user.ledgerId, "餐飲", "expense"),
      paymentSourceId: await ensurePaymentSource(user.ledgerId, "現金"),
      paymentMethod: "cash",
    };
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/transactions", { cookie: user.cookie, body });
    if (this.lastResponse.status === 201) {
      const [stored] = await query<{ merchant: string | null }>(`SELECT merchant FROM transactions WHERE transaction_id = $1`, [this.lastResponse.body.transactionId]);
      assert.equal(stored?.merchant, merchant, "transactions.merchant 應為句中的商家");
      this.transactions[title] = { id: this.lastResponse.body.transactionId, version: this.lastResponse.body.version };
    }
  },
);

// `"{使用者}" 把 "{項目}" 的商家改為 "{商家}"`
When("{string} 把 {string} 的商家改為 {string}", async function (this: LedgerWorld, userName: string, title: string, merchant: string) {
  await patchMerchant(this, userName, title, merchant);
});

// `"{使用者}" 清除 "{項目}" 的商家`
When("{string} 清除 {string} 的商家", async function (this: LedgerWorld, userName: string, title: string) {
  await patchMerchant(this, userName, title, null);
});
