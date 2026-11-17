// 權威 DSL：specs/truth/features/backend/退款/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { parseAmount, parseDate } from "../../shared/parse";

// T138 `"{使用者}" 已歸還 "{對象}" 的退款應退還 {金額}`
// 對 refund_payable 往來新增結清，並回寫該往來最新版本。
Given(
  "{string} 已歸還 {string} 的退款應退還 {amount}",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const debtRefs = Object.entries(this.debts).flatMap(([title, debts]) =>
      Object.entries(debts)
        .filter(([name]) => name === `${counterpartyName}:退款應退還`)
        .map(([name, ref]) => ({ title, name, ref })),
    );
    assert.ok(debtRefs.length > 0, `world.debts 沒有「${counterpartyName}」的退款應退還往來`);

    const [target] = await query<{ debt_id: string; version: number }>(
      `SELECT d.debt_id, d.version
         FROM debts d
         JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.direction = 'refund_payable' AND c.name = $2
          AND d.debt_id = ANY($3::uuid[])
        ORDER BY d.created_at DESC
        LIMIT 1`,
      [user.ledgerId, counterpartyName, debtRefs.map(({ ref }) => ref.id)],
    );
    assert.ok(target, `找不到「${counterpartyName}」的退款應退還往來`);
    const debtRef = debtRefs.find(({ ref }) => ref.id === target.debt_id)?.ref;
    assert.ok(debtRef, `退款應退還往來 ${target.debt_id} 沒有對應的 world ref`);

    const board = await apiRequest("GET", "/debts", { cookie: user.cookie });
    assert.equal(board.status, 200, `取得往來看板失敗（${board.status}）：${JSON.stringify(board.body)}`);
    const settledOn = parseDate(String(board.body.asOf));
    const before = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, target.debt_id],
    );
    const response = await apiRequest("POST", `/debts/${target.debt_id}/settlements`, {
      cookie: user.cookie,
      body: { amount, settledOn },
    });
    assert.equal(
      response.status,
      201,
      `歸還「${counterpartyName}」的退款應退還失敗（${response.status}）：${JSON.stringify(response.body)}`,
    );

    const priorIds = new Set(before.map(({ settlement_id }) => settlement_id));
    const added = (
      await query<{ settlement_id: string; settled_on: string; amount: number }>(
        `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
           FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, target.debt_id],
      )
    ).filter(({ settlement_id }) => !priorIds.has(settlement_id));
    assert.equal(added.length, 1, "歸還退款應退還應新增一筆結清紀錄");
    assert.deepEqual(
      { settledOn: added[0].settled_on, amount: added[0].amount },
      { settledOn, amount },
      "退款應退還的結清日期與金額不符",
    );

    const [updated] = await query<{ version: number }>(
      `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2 AND direction = 'refund_payable'`,
      [user.ledgerId, target.debt_id],
    );
    assert.ok(updated, `歸還後找不到「${counterpartyName}」的退款應退還往來`);
    debtRef.version = updated.version;
  },
);

// T145 `"{使用者}" 刪除 "{項目}" 一筆不存在的退款`
// 以隨機退款識別呼叫 DELETE /transactions/{id}/refunds/{refundId}；回寫 world.lastResponse，帳本不變。
When(
  "{string} 刪除 {string} 一筆不存在的退款",
  async function (this: LedgerWorld, userName: string, title: string) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到收支「${title}」，請先以 Given 建立`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("DELETE", `/transactions/${transaction.id}/refunds/${randomUUID()}`, {
      cookie: user.cookie,
      ifMatch: transaction.version,
    });

    const afterSnapshot = await takeSnapshot(user.ledgerId);
    assert.deepEqual(afterSnapshot, this.beforeSnapshot, `刪除不存在的退款時「${title}」的帳本內容應不變`);
  },
);

// T146 `"{對象}" 那筆 "{項目}" 代墊如下：`
// 再讀往來明細，逐列比對四項金額與狀態，並由 debts、settlements、refund_allocations 重算。
Then(
  "{string} 那筆 {string} 代墊如下：",
  async function (this: LedgerWorld, counterpartyName: string, title: string, table: DataTable) {
    const user = await this.user();
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到代墊付款「${title}」，請先以 Given 建立`);

    const debtRef = this.debts[title]?.[counterpartyName];
    assert.ok(debtRef, `world.debts[${title}] 沒有「${counterpartyName}」的代墊往來`);
    const [debt] = await query<{
      debt_id: string;
      original_amount: number;
      settled_amount: number;
      refund_offset_amount: number;
    }>(
      `SELECT d.debt_id, d.original_amount,
              COALESCE((SELECT SUM(s.amount) FROM settlements s
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
              COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                         WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0)::int AS refund_offset_amount
         FROM debts d
        WHERE d.ledger_id = $1 AND d.debt_id = $2 AND d.source_transaction_id = $3 AND d.direction = 'advanced'`,
      [user.ledgerId, debtRef.id, transaction.id],
    );
    assert.ok(debt, `資料庫找不到「${title}」對「${counterpartyName}」的代墊往來`);

    this.lastResponse = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
    assert.equal(this.lastResponse.status, 200, `取得代墊往來明細失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`);
    const detail = this.lastResponse;
    const remainingAmount = debt.original_amount - debt.settled_amount - debt.refund_offset_amount;
    const status = remainingAmount === 0 ? "settled" : "open";

    const fieldMap: Record<string, keyof typeof debt | "remaining_amount" | "status"> = {
      原始金額: "original_amount",
      已還: "settled_amount",
      退款抵減: "refund_offset_amount",
      剩餘: "remaining_amount",
      狀態: "status",
    };
    const expected = table.hashes().map((row) => {
      const field = row["項目"];
      const amountText = row["金額"];
      assert.ok(field && fieldMap[field], `不支援的代墊明細項目「${field}」`);
      assert.ok(amountText !== undefined, `代墊明細「${field}」缺少金額`);
      if (field === "狀態") {
        const expectedStatus = amountText === "已結清" ? "settled" : amountText === "未結清" ? "open" : amountText;
        assert.equal(detail.body?.status, expectedStatus, `往來明細狀態應為「${amountText}」`);
        assert.equal(status, expectedStatus, `資料庫重算狀態應為「${amountText}」`);
        return;
      }

      const value = field === "原始金額"
        ? debt.original_amount
        : field === "已還"
          ? debt.settled_amount
          : field === "退款抵減"
            ? debt.refund_offset_amount
            : remainingAmount;
      const expectedAmount = parseAmount(amountText);
      const responseField = field === "原始金額"
        ? "originalAmount"
        : field === "已還"
          ? "settledAmount"
          : field === "退款抵減"
            ? "refundOffsetAmount"
            : "remainingAmount";
      assert.equal(Number(detail.body?.[responseField]), expectedAmount, `API 往來明細「${field}」不符`);
      assert.equal(value, expectedAmount, `資料庫重算往來明細「${field}」不符`);
    });

    // Each DataTable row is checked above; ensure at least one requested field was provided.
    assert.ok(expected.length > 0, "代墊明細表格不可為空");
    assert.equal(detail.body?.debtId, debt.debt_id, "API 回傳的 debtId 與目標代墊往來不同");
  },
);

// T140 `"{使用者}" 在 {日期} 對 "{項目}" 記下代墊退款 {金額}，分配如下：`
// 退款金額依自己／各代墊對象整組分配；多還部分建立 refund_payable 往來。
When(
  "{string} 在 {date} 對 {string} 記下代墊退款 {int}，分配如下：",
  async function (
    this: LedgerWorld,
    userName: string,
    refundDate: string,
    title: string,
    amount: number,
    table: DataTable,
  ) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到代墊付款「${title}」，請先以 Given 建立`);

    const [beforeTransaction] = await query<{
      kind: string;
      amount: number;
      payment_total: number | null;
      version: number;
    }>(
      `SELECT kind::text AS kind, amount, payment_total, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(beforeTransaction, `資料庫找不到代墊付款「${title}」`);
    assert.equal(beforeTransaction.kind, "split_payment", `「${title}」必須是代墊付款`);

    const debtRows = await query<{
      debt_id: string;
      counterparty_id: string;
      counterparty_name: string;
      original_amount: number;
      settled_amount: number;
      prior_refund_offset: number;
      version: number;
    }>(
      `SELECT d.debt_id, d.counterparty_id, c.name AS counterparty_name,
              d.original_amount, d.version,
              COALESCE((SELECT SUM(s.amount) FROM settlements s
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
              COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                         WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0)::int AS prior_refund_offset
         FROM debts d
         JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.source_transaction_id = $2 AND d.direction = 'advanced'
        ORDER BY c.name, d.created_at`,
      [user.ledgerId, transaction.id],
    );

    let selfAmount = 0;
    const allocations: Array<{ name: string; debtId: string; amount: number; offsetAmount: number }> = [];
    const seen = new Set<string>();
    for (const row of table.hashes()) {
      const name = row["分配"]?.trim();
      assert.ok(name, "退款分配表每列都必須指定自己或對象");
      assert.ok(row["金額"] !== undefined, `退款分配「${name}」缺少金額`);
      const allocationAmount = parseAmount(row["金額"]);
      assert.ok(allocationAmount >= 0, `退款分配「${name}」金額不可為負數`);
      assert.ok(!seen.has(name), `退款分配不可重複列出「${name}」`);
      seen.add(name);

      if (name === "自己") {
        selfAmount = allocationAmount;
        continue;
      }

      const debt = debtRows.find((candidate) => candidate.counterparty_name === name);
      assert.ok(debt, `「${title}」沒有對「${name}」的代墊往來`);
      this.debts[title] ??= {};
      this.debts[title][name] ??= { id: debt.debt_id, version: debt.version };
      const remaining = debt.original_amount - debt.settled_amount - debt.prior_refund_offset;
      allocations.push({
        name,
        debtId: debt.debt_id,
        amount: allocationAmount,
        offsetAmount: Math.min(allocationAmount, Math.max(0, remaining)),
      });
    }
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", `/transactions/${transaction.id}/refunds`, {
      cookie: user.cookie,
      body: {
        refundDate,
        amount,
        selfAmount,
        allocations: allocations.map(({ debtId, amount: allocationAmount }) => ({ debtId, amount: allocationAmount })),
      },
    });

    const after = await takeSnapshot(user.ledgerId);
    const [afterTransaction] = await query<{ amount: number; payment_total: number | null; version: number }>(
      `SELECT amount, payment_total, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(afterTransaction, `退款操作後找不到原代墊付款「${title}」`);
    assert.equal(afterTransaction.amount, beforeTransaction.amount, `記下「${title}」退款不應改變原交易金額`);
    assert.equal(afterTransaction.payment_total, beforeTransaction.payment_total, `記下「${title}」退款不應改變付款合計`);

    if (this.lastResponse.status === 201) {
      const refundId: string | undefined = this.lastResponse.body?.refund?.refundId;
      assert.ok(refundId, `成功記下「${title}」代墊退款的回應缺少 refundId：${JSON.stringify(this.lastResponse.body)}`);
      const [storedRefund] = await query<{
        transaction_id: string;
        refund_date: string;
        amount: number;
        self_amount: number;
      }>(
        `SELECT transaction_id::text AS transaction_id,
                to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
           FROM refunds WHERE ledger_id = $1 AND refund_id = $2`,
        [user.ledgerId, refundId],
      );
      assert.deepEqual(
        storedRefund,
        { transaction_id: transaction.id, refund_date: refundDate, amount, self_amount: selfAmount },
        `「${title}」代墊退款的權威狀態不符`,
      );

      const storedAllocations = await query<{
        debt_id: string;
        amount: number;
        offset_amount: number;
        overpaid_debt_id: string | null;
        overpaid_direction: string | null;
        overpaid_original: number | null;
        overpaid_source_refund: string | null;
        overpaid_counterparty_id: string | null;
        allocated_counterparty_id: string;
      }>(
        `SELECT ra.debt_id, ra.amount, ra.offset_amount, ra.overpaid_debt_id,
                od.direction::text AS overpaid_direction, od.original_amount AS overpaid_original,
                od.source_refund_id::text AS overpaid_source_refund, od.counterparty_id::text AS overpaid_counterparty_id,
                d.counterparty_id::text AS allocated_counterparty_id
           FROM refund_allocations ra
           JOIN debts d ON d.ledger_id = ra.ledger_id AND d.debt_id = ra.debt_id
           LEFT JOIN debts od ON od.ledger_id = ra.ledger_id AND od.debt_id = ra.overpaid_debt_id
          WHERE ra.ledger_id = $1 AND ra.refund_id = $2`,
        [user.ledgerId, refundId],
      );
      assert.equal(storedAllocations.length, allocations.length, `「${title}」退款分配列數不符`);
      for (const expected of allocations) {
        const stored = storedAllocations.find((candidate) => candidate.debt_id === expected.debtId);
        assert.ok(stored, `退款分配缺少「${expected.name}」的往來`);
        const debt = debtRows.find((candidate) => candidate.debt_id === expected.debtId);
        assert.ok(debt, `找不到「${expected.name}」的原代墊往來`);
        assert.deepEqual(
          {
            amount: stored.amount,
            offsetAmount: stored.offset_amount,
            counterpartyId: stored.allocated_counterparty_id,
          },
          { amount: expected.amount, offsetAmount: expected.offsetAmount, counterpartyId: debt.counterparty_id },
          `退款分配「${expected.name}」的抵減金額或往來識別不符`,
        );

        const overpaid = expected.amount - expected.offsetAmount;
        if (overpaid > 0) {
          assert.ok(stored.overpaid_debt_id, `「${expected.name}」多還 ${overpaid}，應建立退款應退還往來`);
          assert.deepEqual(
            {
              direction: stored.overpaid_direction,
              originalAmount: stored.overpaid_original,
              sourceRefundId: stored.overpaid_source_refund,
              counterpartyId: stored.overpaid_counterparty_id,
            },
            {
              direction: "refund_payable",
              originalAmount: overpaid,
              sourceRefundId: refundId,
              counterpartyId: debt.counterparty_id,
            },
            `「${expected.name}」多還部分的退款應退還往來不符`,
          );
          this.debts[title][`${expected.name}:退款應退還`] = {
            id: stored.overpaid_debt_id,
            version: undefined,
          };
        } else {
          assert.equal(stored.overpaid_debt_id, null, `「${expected.name}」未多還，不應建立退款應退還往來`);
        }
      }

      assert.equal(afterTransaction.version, beforeTransaction.version + 1, `記下「${title}」退款後原交易版本應遞增`);
      assert.equal(afterTransaction.version, this.lastResponse.body?.transaction?.version, `退款回應與原交易版本不一致`);
      transaction.version = afterTransaction.version;
      const refunds = (this.refunds[title] ??= []);
      refunds.push({ id: refundId, refundDate, amount, selfAmount });
      refunds.sort((a, b) => String(a.refundDate).localeCompare(String(b.refundDate)));
    } else {
      assert.deepEqual(after, this.beforeSnapshot, `代墊退款被拒絕（${this.lastResponse.status}）時原消費、退款與往來都必須不變`);
      assert.equal(afterTransaction.version, beforeTransaction.version, `代墊退款被拒絕時原交易版本不應改變`);
    }
  },
);

// T144 `"{使用者}" 刪除 "{項目}" {日期} 的退款`
// 以原消費目前版本刪除退款；成功時一併撤回分配與退款應退還往來，失敗時帳本不變。
When(
  "{string} 刪除 {string} {date} 的退款",
  async function (this: LedgerWorld, userName: string, title: string, refundDate: string) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到收支「${title}」，請先以 Given 建立`);

    const refundRef = (this.refunds[title] ?? []).find((refund) => refund.refundDate === refundDate);
    assert.ok(refundRef, `world.refunds[${title}] 沒有 ${refundDate} 的退款`);

    const [beforeTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(beforeTransaction, `資料庫找不到原收支「${title}」`);

    const [beforeRefund] = await query<{
      refund_id: string;
      refund_date: string;
      amount: number;
      self_amount: number;
    }>(
      `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 AND refund_id = $3`,
      [user.ledgerId, transaction.id, refundRef.id],
    );
    assert.ok(beforeRefund, `資料庫找不到「${title}」在 ${refundDate} 的退款`);
    assert.equal(beforeRefund.refund_date, refundDate, `退款識別與日期 ${refundDate} 不符`);

    const beforeAllocations = await query<{ debt_id: string; amount: number; offset_amount: number; overpaid_debt_id: string | null }>(
      `SELECT debt_id, amount, offset_amount, overpaid_debt_id
         FROM refund_allocations WHERE ledger_id = $1 AND refund_id = $2 ORDER BY debt_id`,
      [user.ledgerId, refundRef.id],
    );
    const beforePayables = await query<{ debt_id: string; counterparty_id: string; original_amount: number; version: number }>(
      `SELECT debt_id, counterparty_id, original_amount, version
         FROM debts WHERE ledger_id = $1 AND source_refund_id = $2 AND direction = 'refund_payable' ORDER BY debt_id`,
      [user.ledgerId, refundRef.id],
    );

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("DELETE", `/transactions/${transaction.id}/refunds/${refundRef.id}`, {
      cookie: user.cookie,
      ifMatch: beforeTransaction.version,
    });

    const afterSnapshot = await takeSnapshot(user.ledgerId);
    const [afterTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(afterTransaction, `刪除退款後找不到原收支「${title}」`);
    assert.equal(afterTransaction.amount, beforeTransaction.amount, `刪除退款不應改變原收支「${title}」金額`);

    if (this.lastResponse.status === 200 || this.lastResponse.status === 204) {
      const [remainingRefund] = await query<{ refund_id: string }>(
        `SELECT refund_id FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 AND refund_id = $3`,
        [user.ledgerId, transaction.id, refundRef.id],
      );
      assert.equal(remainingRefund, undefined, `成功刪除後退款 ${refundRef.id} 仍存在`);
      assert.deepEqual(
        await query(`SELECT debt_id, amount, offset_amount, overpaid_debt_id FROM refund_allocations WHERE ledger_id = $1 AND refund_id = $2`, [
          user.ledgerId,
          refundRef.id,
        ]),
        [],
        `成功刪除退款 ${refundRef.id} 後分配列應一併移除`,
      );
      assert.deepEqual(
        await query(`SELECT debt_id FROM debts WHERE ledger_id = $1 AND source_refund_id = $2 AND direction = 'refund_payable'`, [
          user.ledgerId,
          refundRef.id,
        ]),
        [],
        `成功刪除退款 ${refundRef.id} 後退款應退還往來應一併移除`,
      );
      assert.equal(afterTransaction.version, beforeTransaction.version + 1, `刪除退款後原收支版本應遞增`);
      transaction.version = afterTransaction.version;
      this.refunds[title] = (this.refunds[title] ?? []).filter((refund) => refund.id !== refundRef.id);

      const removedPayableIds = new Set(beforePayables.map(({ debt_id }) => debt_id));
      const debtRefs = this.debts[title];
      if (debtRefs) {
        for (const [name, ref] of Object.entries(debtRefs)) {
          if (removedPayableIds.has(ref.id)) delete debtRefs[name];
        }
      }
    } else {
      assert.deepEqual(afterSnapshot, this.beforeSnapshot, `退款刪除被拒絕（${this.lastResponse.status}）時帳本應不變`);
      assert.deepEqual(afterTransaction, beforeTransaction, `退款刪除被拒絕時原收支應不變`);
      assert.deepEqual(
        await query(`SELECT debt_id, amount, offset_amount, overpaid_debt_id FROM refund_allocations WHERE ledger_id = $1 AND refund_id = $2 ORDER BY debt_id`, [
          user.ledgerId,
          refundRef.id,
        ]),
        beforeAllocations,
        `退款刪除被拒絕時退款分配應不變`,
      );
      assert.deepEqual(
        await query(`SELECT debt_id, counterparty_id, original_amount, version FROM debts WHERE ledger_id = $1 AND source_refund_id = $2 AND direction = 'refund_payable' ORDER BY debt_id`, [
          user.ledgerId,
          refundRef.id,
        ]),
        beforePayables,
        `退款刪除被拒絕時退款應退還往來應不變`,
      );
    }
  },
);

// T139 `"{使用者}" 在 {日期} 對 "{項目}" 記下退款 {金額}`
// 對指定交易呼叫 POST /transactions/{transactionId}/refunds。一般支出退款全額歸自己；成功時退款新增而原消費金額不變，失敗時兩者不變。
When(
  "{string} 在 {date} 對 {string} 記下退款 {amount}",
  async function (this: LedgerWorld, userName: string, refundDate: string, title: string, amount: number) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到收支「${title}」，請先以 Given 建立`);

    const [beforeTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(beforeTransaction, `資料庫找不到收支「${title}」`);
    const beforeRefunds = await query<{ refund_id: string; refund_date: string; amount: number; self_amount: number }>(
      `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 ORDER BY refund_date, created_at`,
      [user.ledgerId, transaction.id],
    );

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", `/transactions/${transaction.id}/refunds`, {
      cookie: user.cookie,
      body: { refundDate, amount },
    });

    const [afterTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    const afterRefunds = await query<{ refund_id: string; refund_date: string; amount: number; self_amount: number }>(
      `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 ORDER BY refund_date, created_at`,
      [user.ledgerId, transaction.id],
    );

    assert.ok(afterTransaction, `退款操作後找不到原收支「${title}」`);
    assert.equal(afterTransaction.amount, beforeTransaction.amount, `記下「${title}」退款不應改變原消費金額`);

    if (this.lastResponse.status === 201) {
      const refundId: string | undefined = this.lastResponse.body?.refund?.refundId;
      assert.ok(refundId, `成功退款回應缺少 refundId：${JSON.stringify(this.lastResponse.body)}`);
      const [created] = await query<{ transaction_id: string; refund_date: string; amount: number; self_amount: number }>(
        `SELECT transaction_id::text AS transaction_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
           FROM refunds WHERE ledger_id = $1 AND refund_id = $2`,
        [user.ledgerId, refundId],
      );
      assert.deepEqual(
        created,
        { transaction_id: transaction.id, refund_date: refundDate, amount, self_amount: amount },
        `「${title}」退款的權威狀態不符`,
      );
      assert.equal(afterRefunds.length, beforeRefunds.length + 1, `「${title}」應新增一筆退款`);
      assert.equal(afterTransaction.version, this.lastResponse.body?.transaction?.version, `「${title}」的退款回應與資料庫版本不一致`);
      transaction.version = afterTransaction.version;

      const refunds = (this.refunds[title] ??= []);
      refunds.push({ id: refundId, refundDate, amount });
      refunds.sort((a, b) => String(a.refundDate).localeCompare(String(b.refundDate)));
    } else {
      assert.equal(afterTransaction.version, beforeTransaction.version, `退款被拒絕時「${title}」的交易版本不應改變`);
      assert.deepEqual(afterRefunds, beforeRefunds, `退款被拒絕時「${title}」的退款清單不應改變`);
    }
  },
);

// T141 `"{使用者}" 把 "{項目}" {日期} 的退款改為 {金額}`
// 以原消費目前版本修改一般退款；成功時只更新該退款金額，失敗時退款與原交易都不變。
When(
  "{string} 把 {string} {date} 的退款改為 {amount}",
  async function (this: LedgerWorld, userName: string, title: string, refundDate: string, amount: number) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到原收支「${title}」，請先以 Given 建立`);

    const refundRef = (this.refunds[title] ?? []).find((refund) => refund.refundDate === refundDate);
    assert.ok(refundRef, `world.refunds[${title}] 沒有 ${refundDate} 的退款`);

    const [beforeTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(beforeTransaction, `資料庫找不到原收支「${title}」`);
    const [beforeRefund] = await query<{
      refund_id: string;
      refund_date: string;
      amount: number;
      self_amount: number;
    }>(
      `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 AND refund_id = $3`,
      [user.ledgerId, transaction.id, refundRef.id],
    );
    assert.ok(beforeRefund, `資料庫找不到「${title}」在 ${refundDate} 的退款`);
    assert.equal(beforeRefund.refund_date, refundDate, `退款識別與日期 ${refundDate} 不符`);

    const beforeRefunds = await query<{
      refund_id: string;
      refund_date: string;
      amount: number;
      self_amount: number;
    }>(
      `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 ORDER BY refund_date, created_at`,
      [user.ledgerId, transaction.id],
    );
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("PATCH", `/transactions/${transaction.id}/refunds/${refundRef.id}`, {
      cookie: user.cookie,
      ifMatch: beforeTransaction.version,
      body: { refundDate, amount },
    });

    const [afterTransaction] = await query<{ amount: number; version: number }>(
      `SELECT amount, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    const afterRefunds = await query<{
      refund_id: string;
      refund_date: string;
      amount: number;
      self_amount: number;
    }>(
      `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 ORDER BY refund_date, created_at`,
      [user.ledgerId, transaction.id],
    );
    const afterSnapshot = await takeSnapshot(user.ledgerId);

    assert.ok(afterTransaction, `修改退款後找不到原收支「${title}」`);
    assert.equal(afterTransaction.amount, beforeTransaction.amount, `修改退款不應改變原收支「${title}」金額`);
    if (this.lastResponse.status === 200) {
      const [updatedRefund] = await query<{
        refund_id: string;
        refund_date: string;
        amount: number;
        self_amount: number;
      }>(
        `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
           FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 AND refund_id = $3`,
        [user.ledgerId, transaction.id, refundRef.id],
      );
      assert.deepEqual(
        updatedRefund,
        { ...beforeRefund, amount, self_amount: amount },
        `「${title}」在 ${refundDate} 的退款更新結果不符`,
      );
      assert.equal(afterRefunds.length, beforeRefunds.length, `修改退款不應增減退款筆數`);
      for (const prior of beforeRefunds) {
        if (prior.refund_id === refundRef.id) continue;
        const current = afterRefunds.find((refund) => refund.refund_id === prior.refund_id);
        assert.ok(current, `修改退款不應移除其他退款 ${prior.refund_id}`);
        assert.deepEqual(
          current.refund_id === refundRef.id ? current : { ...current, amount: prior.amount, self_amount: prior.self_amount },
          prior,
          `修改退款不應改變其他退款 ${prior.refund_id}`,
        );
      }
      assert.equal(afterTransaction.version, beforeTransaction.version + 1, `修改退款後原收支版本應遞增`);
      assert.equal(afterTransaction.version, this.lastResponse.body?.transaction?.version, `修改退款回應與原收支版本不一致`);
      transaction.version = afterTransaction.version;
      refundRef.amount = amount;
    } else {
      assert.deepEqual(afterRefunds, beforeRefunds, `退款修改被拒絕時「${title}」的退款清單應不變`);
      assert.deepEqual(afterSnapshot, this.beforeSnapshot, `退款修改被拒絕時帳本內容應不變`);
      assert.equal(afterTransaction.version, beforeTransaction.version, `退款修改被拒絕時原收支版本應不變`);
    }
  },
);

// T143 `"{使用者}" 修改 "{項目}" 一筆不存在的退款`
// 以隨機退款識別呼叫 PATCH /transactions/{id}/refunds/{refundId}，金額 100；回寫 world.lastResponse。
When(
  "{string} 修改 {string} 一筆不存在的退款",
  async function (this: LedgerWorld, userName: string, title: string) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到收支「${title}」，請先以 Given 建立`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("PATCH", `/transactions/${transaction.id}/refunds/${randomUUID()}`, {
      cookie: user.cookie,
      ifMatch: transaction.version,
      body: { refundDate: "2026-11-20", amount: 100 },
    });
  },
);

// T142 `"{使用者}" 把 "{項目}" {日期} 的代墊退款改為 {金額}，分配如下：`
// 以目前原交易版本重送新退款金額與完整分配；成功時抵減／退款應退還依新值重算，失敗時整本帳不變。
When(
  "{string} 把 {string} {date} 的代墊退款改為 {int}，分配如下：",
  async function (
    this: LedgerWorld,
    userName: string,
    title: string,
    refundDate: string,
    amount: number,
    table: DataTable,
  ) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `找不到代墊付款「${title}」，請先以 Given 建立`);

    const [beforeTransaction] = await query<{
      kind: string;
      amount: number;
      payment_total: number | null;
      version: number;
    }>(
      `SELECT kind::text AS kind, amount, payment_total, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    assert.ok(beforeTransaction, `資料庫找不到代墊付款「${title}」`);
    assert.equal(beforeTransaction.kind, "split_payment", `「${title}」必須是代墊付款`);

    const refundRef = (this.refunds[title] ?? []).find((refund) => refund.refundDate === refundDate);
    assert.ok(refundRef, `world.refunds[${title}] 沒有 ${refundDate} 的退款`);
    const [beforeRefund] = await query<{
      refund_id: string;
      refund_date: string;
      amount: number;
      self_amount: number;
    }>(
      `SELECT refund_id, to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND transaction_id = $2 AND refund_id = $3`,
      [user.ledgerId, transaction.id, refundRef.id],
    );
    assert.ok(beforeRefund, `資料庫找不到「${title}」在 ${refundDate} 的退款`);

    const debtRows = await query<{
      debt_id: string;
      counterparty_id: string;
      counterparty_name: string;
      original_amount: number;
      settled_amount: number;
      other_refund_offset: number;
      version: number;
    }>(
      `SELECT d.debt_id, d.counterparty_id, c.name AS counterparty_name, d.original_amount, d.version,
              COALESCE((SELECT SUM(s.amount) FROM settlements s
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
              COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                         WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id
                           AND ra.refund_id <> $3), 0)::int AS other_refund_offset
         FROM debts d
         JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.source_transaction_id = $2 AND d.direction = 'advanced'
        ORDER BY c.name, d.created_at`,
      [user.ledgerId, transaction.id, refundRef.id],
    );

    let selfAmount = 0;
    const allocations: Array<{ name: string; debtId: string; amount: number; offsetAmount: number; counterpartyId: string }> = [];
    const seen = new Set<string>();
    for (const row of table.hashes()) {
      const name = row["分配"]?.trim();
      assert.ok(name, "代墊退款分配表每列都必須指定自己或對象");
      assert.ok(row["金額"] !== undefined, `退款分配「${name}」缺少金額`);
      const allocationAmount = parseAmount(row["金額"]);
      assert.ok(allocationAmount >= 0, `退款分配「${name}」金額不可為負數`);
      assert.ok(!seen.has(name), `退款分配不可重複列出「${name}」`);
      seen.add(name);

      if (name === "自己") {
        selfAmount = allocationAmount;
        continue;
      }

      const debt = debtRows.find((candidate) => candidate.counterparty_name === name);
      assert.ok(debt, `「${title}」沒有對「${name}」的代墊往來`);
      const remainingBeforeThisRefund = debt.original_amount - debt.settled_amount - debt.other_refund_offset;
      allocations.push({
        name,
        debtId: debt.debt_id,
        counterpartyId: debt.counterparty_id,
        amount: allocationAmount,
        offsetAmount: Math.min(allocationAmount, Math.max(0, remainingBeforeThisRefund)),
      });
    }
    assert.equal(
      selfAmount + allocations.reduce((sum, allocation) => sum + allocation.amount, 0),
      amount,
      "代墊退款分配合計須等於新退款金額",
    );

    const beforeAllocations = await query<{
      debt_id: string;
      amount: number;
      offset_amount: number;
      overpaid_debt_id: string | null;
    }>(
      `SELECT debt_id, amount, offset_amount, overpaid_debt_id
         FROM refund_allocations WHERE ledger_id = $1 AND refund_id = $2`,
      [user.ledgerId, refundRef.id],
    );
    const beforeRefundPayables = await query<{
      debt_id: string;
      counterparty_id: string;
      original_amount: number;
      settled_amount: number;
      version: number;
    }>(
      `SELECT d.debt_id, d.counterparty_id, d.original_amount, d.version,
              COALESCE((SELECT SUM(s.amount) FROM settlements s
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount
         FROM debts d WHERE d.ledger_id = $1 AND d.source_refund_id = $2 AND d.direction = 'refund_payable'`,
      [user.ledgerId, refundRef.id],
    );

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("PATCH", `/transactions/${transaction.id}/refunds/${refundRef.id}`, {
      cookie: user.cookie,
      ifMatch: beforeTransaction.version,
      body: {
        refundDate,
        amount,
        selfAmount,
        allocations: allocations.map(({ debtId, amount: allocationAmount }) => ({ debtId, amount: allocationAmount })),
      },
    });

    const afterSnapshot = await takeSnapshot(user.ledgerId);
    const [afterTransaction] = await query<{ amount: number; payment_total: number | null; version: number }>(
      `SELECT amount, payment_total, version
         FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, transaction.id],
    );
    const [afterRefund] = await query<{ refund_date: string; amount: number; self_amount: number }>(
      `SELECT to_char(refund_date, 'YYYY-MM-DD') AS refund_date, amount, self_amount
         FROM refunds WHERE ledger_id = $1 AND refund_id = $2`,
      [user.ledgerId, refundRef.id],
    );
    assert.ok(afterTransaction, `修改代墊退款後找不到原交易「${title}」`);
    assert.equal(afterTransaction.amount, beforeTransaction.amount, `修改代墊退款不應改變原交易金額`);
    assert.equal(afterTransaction.payment_total, beforeTransaction.payment_total, `修改代墊退款不應改變付款合計`);

    if (this.lastResponse.status === 200) {
      assert.ok(afterRefund, `成功修改後找不到退款「${refundRef.id}」`);
      assert.deepEqual(afterRefund, { refund_date: refundDate, amount, self_amount: selfAmount }, "代墊退款的新金額／自己分配不符");

      const afterAllocations = await query<{
        debt_id: string;
        amount: number;
        offset_amount: number;
        overpaid_debt_id: string | null;
      }>(
        `SELECT debt_id, amount, offset_amount, overpaid_debt_id
           FROM refund_allocations WHERE ledger_id = $1 AND refund_id = $2`,
        [user.ledgerId, refundRef.id],
      );
      assert.equal(afterAllocations.length, allocations.length, "修改後代墊退款分配列數不符");
      for (const expected of allocations) {
        const stored = afterAllocations.find((row) => row.debt_id === expected.debtId);
        assert.ok(stored, `修改後分配缺少「${expected.name}」`);
        assert.deepEqual(
          { amount: stored.amount, offsetAmount: stored.offset_amount },
          { amount: expected.amount, offsetAmount: expected.offsetAmount },
          `修改後「${expected.name}」的退款分配／抵減金額不符`,
        );
      }

      const expectedPayables = allocations.filter((allocation) => allocation.amount > allocation.offsetAmount);
      const afterPayables = await query<{
        debt_id: string;
        counterparty_id: string;
        original_amount: number;
        settled_amount: number;
        version: number;
      }>(
        `SELECT d.debt_id, d.counterparty_id, d.original_amount, d.version,
                COALESCE((SELECT SUM(s.amount) FROM settlements s
                           WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount
           FROM debts d WHERE d.ledger_id = $1 AND d.source_refund_id = $2 AND d.direction = 'refund_payable'`,
        [user.ledgerId, refundRef.id],
      );
      assert.equal(afterPayables.length, expectedPayables.length, "修改後退款應退還往來數量不符");
      for (const expected of expectedPayables) {
        const payable = afterPayables.find((row) => row.counterparty_id === expected.counterpartyId);
        assert.ok(payable, `修改後缺少「${expected.name}」的退款應退還往來`);
        assert.equal(payable.original_amount, expected.amount - expected.offsetAmount, `「${expected.name}」退款應退還原始金額不符`);
        const split = afterAllocations.find((row) => row.debt_id === expected.debtId);
        assert.ok(split?.overpaid_debt_id, `「${expected.name}」的分配列應連到退款應退還往來`);
        assert.equal(split.overpaid_debt_id, payable.debt_id, `「${expected.name}」的分配列與退款應退還往來識別不一致`);
      }

      assert.equal(afterTransaction.version, beforeTransaction.version + 1, "修改代墊退款後原交易版本應遞增");
      assert.equal(afterTransaction.version, this.lastResponse.body?.transaction?.version, "修改代墊退款回應版本與資料庫不一致");
      transaction.version = afterTransaction.version;
      refundRef.amount = amount;
      refundRef.selfAmount = selfAmount;
    } else {
      assert.deepEqual(afterSnapshot, this.beforeSnapshot, `代墊退款修改被拒絕（${this.lastResponse.status}）時帳本應不變`);
      assert.deepEqual(afterRefund, {
        refund_date: beforeRefund.refund_date,
        amount: beforeRefund.amount,
        self_amount: beforeRefund.self_amount,
      }, "代墊退款修改被拒絕時原退款資料應不變");
      assert.deepEqual(
        await query(`SELECT debt_id, amount, offset_amount, overpaid_debt_id FROM refund_allocations WHERE ledger_id = $1 AND refund_id = $2`, [
          user.ledgerId,
          refundRef.id,
        ]),
        beforeAllocations,
        "代墊退款修改被拒絕時原分配應不變",
      );
      assert.deepEqual(
        await query(`SELECT debt_id, counterparty_id, original_amount, version FROM debts WHERE ledger_id = $1 AND source_refund_id = $2 AND direction = 'refund_payable'`, [
          user.ledgerId,
          refundRef.id,
        ]),
        beforeRefundPayables.map(({ debt_id, counterparty_id, original_amount, version }) => ({ debt_id, counterparty_id, original_amount, version })),
        "代墊退款修改被拒絕時退款應退還往來應不變",
      );
      assert.equal(afterTransaction.version, beforeTransaction.version, "代墊退款修改被拒絕時原交易版本應不變");
    }
  },
);
