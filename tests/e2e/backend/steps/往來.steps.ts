// 權威 DSL：specs/truth/features/backend/往來/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DataTable, Given, Then, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import type { LedgerWorld, Ref } from "../support/world";
import { query } from "../../shared/db";
import { parseAmount, parseDate } from "../../shared/parse";
import { takeSnapshot } from "../support/snapshot";
import { ensureCounterparty } from "../../shared/reference-data";

// T108 `"{使用者}" 已收回 "{對象}" 那筆借出 {金額}`
// 對 world.debts[對象] 中方向 lent 的往來記錄一筆結清，日期取測試伺服器 asOf；新增 settlement 後回寫最新往來版本。
Given(
  "{string} 已收回 {string} 那筆借出 {amount}",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的往來，無法收回借出`);

    const lentDebts = await query<{ debt_id: string; occurred_on: string }>(
      `SELECT debt_id, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on FROM debts
         WHERE ledger_id = $1 AND direction = 'lent' AND debt_id = ANY($2::uuid[])
         ORDER BY occurred_on DESC, created_at DESC`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    const target = lentDebts[0];
    assert.ok(target, `world.debts「${counterpartyName}」中沒有方向 lent 的借出`);
    const debtRef = refs.find((ref) => ref.id === target.debt_id);
    assert.ok(debtRef, `找不到「${counterpartyName}」借出 ${target.debt_id} 的 world ref`);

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
    assert.equal(response.status, 201, `收回「${counterpartyName}」借出失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const beforeIds = new Set(before.map((row) => row.settlement_id));
    const added = (
      await query<{ settlement_id: string; settled_on: string; amount: number }>(
        `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
           FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, target.debt_id],
      )
    ).filter((row) => !beforeIds.has(row.settlement_id));
    assert.equal(added.length, 1, `收回「${counterpartyName}」借出應新增一筆 settlements`);
    assert.deepEqual(
      { settledOn: added[0].settled_on, amount: added[0].amount },
      { settledOn, amount },
      `收回「${counterpartyName}」借出的結清資料不符`,
    );

    const [debtAfter] = await query<{ version: number }>(
      `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, target.debt_id],
    );
    assert.ok(debtAfter, `找不到收回後的借出「${counterpartyName}」`);
    debtRef.version = debtAfter.version;

    const previous = this.settlements[counterpartyName];
    assert.ok(previous === undefined || Array.isArray(previous), `world.settlements「${counterpartyName}」不是借出／借入結清清單`);
    const list = previous ?? [];
    list.push({ id: added[0].settlement_id, debtId: target.debt_id, settledOn, amount, direction: "lent" });
    list.sort((a, b) => String(a.settledOn).localeCompare(String(b.settledOn)));
    this.settlements[counterpartyName] = list;
  },
);

// T128 `"{使用者}" 查看狀態為 "{狀態}" 的往來款`
// 依狀態對應 open/settled 呼叫 GET /debts?status=，回寫回應並核對兩側項目的推導狀態。
When(
  "{string} 查看狀態為 {string} 的往來款",
  async function (this: LedgerWorld, userName: string, statusName: string) {
    const apiStatusByLabel: Record<string, "open" | "settled"> = {
      未結清: "open",
      已結清: "settled",
    };
    const apiStatus = apiStatusByLabel[statusName];
    assert.ok(apiStatus, `無法辨識往來狀態「${statusName}」`);

    const user = await this.user(userName);
    this.lastResponse = await apiRequest("GET", `/debts?status=${apiStatus}`, { cookie: user.cookie });
    assert.equal(this.lastResponse.status, 200, `依「${statusName}」查詢往來款失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`);

    const items = [
      ...(this.lastResponse.body?.receivable?.items ?? []),
      ...(this.lastResponse.body?.payable?.items ?? []),
    ];
    assert.ok(this.lastResponse.body?.receivable && this.lastResponse.body?.payable, "往來看板應同時回傳 receivable 與 payable");
    for (const item of items) {
      assert.equal(item.status, apiStatus, `狀態篩選「${statusName}」回傳了 status=${item.status} 的往來 ${item.debtId}`);
    }
  },
);

// T127 `"{使用者}" 查看往來款`
// 呼叫 GET /debts，回寫請求回應；遵循共用約定先保存操作前帳本快照。
When("{string} 查看往來款", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", "/debts", { cookie: user.cookie });
});

// T126 `"{使用者}" 刪除 "{對象}" 那筆借出一筆不存在的收回紀錄`
// 以隨機 settlementId 呼叫 DELETE；保存回應供共用拒絕斷言檢查。
When(
  "{string} 刪除 {string} 那筆借出一筆不存在的收回紀錄",
  async function (this: LedgerWorld, userName: string, counterpartyName: string) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的借出往來`);

    const [debt] = await query<{ debt_id: string; version: number }>(
      `SELECT d.debt_id, d.version
         FROM debts d JOIN counterparties c
           ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.direction = 'lent' AND d.debt_id = ANY($2::uuid[])
          AND c.name = $3 AND d.source_transaction_id IS NULL AND d.source_refund_id IS NULL
        ORDER BY d.occurred_on DESC, d.created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id), counterpartyName],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的手動借出往來`);

    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest(
      "DELETE",
      `/debts/${debt.debt_id}/settlements/${randomUUID()}`,
      { cookie: user.cookie, ifMatch: debt.version },
    );
  },
);

// T125 `"{使用者}" 刪除 "{對象}" 那筆借出 {日期} 的收回紀錄`
// 刪除指定日期的借出結清；剩餘依結清重算，並回寫最新往來版本。
When(
  "{string} 刪除 {string} 那筆借出 {date} 的收回紀錄",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, settledOnText: string) {
    const user = await this.user(userName);
    const settledOn = parseDate(settledOnText);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的借出`);

    const debts = await query<{ debt_id: string; version: number }>(
      `SELECT debt_id, version FROM debts
         WHERE ledger_id = $1 AND direction = 'lent' AND debt_id = ANY($2::uuid[])`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    assert.ok(debts.length > 0, `找不到「${counterpartyName}」的借出往來`);
    const debtIds = debts.map((row) => row.debt_id);
    const [target] = await query<{
      settlement_id: string;
      debt_id: string;
      amount: number;
      version: number;
    }>(
      `SELECT s.settlement_id, s.debt_id, s.amount, d.version
         FROM settlements s
         JOIN debts d ON d.ledger_id = s.ledger_id AND d.debt_id = s.debt_id
        WHERE s.ledger_id = $1 AND s.debt_id = ANY($2::uuid[]) AND s.settled_on = $3
        ORDER BY s.created_at DESC LIMIT 1`,
      [user.ledgerId, debtIds, settledOn],
    );
    assert.ok(target, `「${counterpartyName}」在 ${settledOn} 沒有借出收回紀錄`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const detailBefore = await apiRequest("GET", `/debts/${target.debt_id}`, { cookie: user.cookie });
    assert.equal(detailBefore.status, 200, `取得借出明細失敗（${detailBefore.status}）`);
    const remainingBefore: number = detailBefore.body.remainingAmount;
    const settlementRowsBefore = await query<{ settlement_id: string; amount: number }>(
      `SELECT settlement_id, amount FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settlement_id`,
      [user.ledgerId, target.debt_id],
    );

    this.lastResponse = await apiRequest(
      "DELETE",
      `/debts/${target.debt_id}/settlements/${target.settlement_id}`,
      { cookie: user.cookie, ifMatch: target.version },
    );
    assert.equal(
      this.lastResponse.status,
      200,
      `刪除「${counterpartyName}」${settledOn} 收回紀錄失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );

    const settlementRowsAfter = await query<{ settlement_id: string; amount: number }>(
      `SELECT settlement_id, amount FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settlement_id`,
      [user.ledgerId, target.debt_id],
    );
    assert.ok(
      !settlementRowsAfter.some((row) => row.settlement_id === target.settlement_id),
      `結清 ${target.settlement_id} 應已刪除`,
    );
    assert.equal(
      settlementRowsAfter.length,
      settlementRowsBefore.length - 1,
      "刪除一筆結清後其餘結清紀錄應保留",
    );
    assert.deepEqual(
      (await takeSnapshot(user.ledgerId)).transactions,
      before.transactions,
      "刪除借出結清不得變更收支",
    );
    const detailAfter = await apiRequest("GET", `/debts/${target.debt_id}`, { cookie: user.cookie });
    assert.equal(detailAfter.status, 200, `重新讀取借出明細失敗（${detailAfter.status}）`);
    assert.equal(
      detailAfter.body.remainingAmount,
      remainingBefore + target.amount,
      "刪除收回紀錄後待收回金額應增加該筆結清金額",
    );
    const [debtAfter] = await query<{ version: number }>(
      `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, target.debt_id],
    );
    assert.ok(debtAfter, "刪除結清後借出往來仍應存在");
    const debtRef = refs.find((ref) => ref.id === target.debt_id);
    assert.ok(debtRef, "刪除結清後找不到 world 借出往來參照");
    debtRef.version = debtAfter.version;

    const settlements = this.settlements[counterpartyName];
    if (Array.isArray(settlements)) {
      this.settlements[counterpartyName] = settlements.filter(
        (row) => row.id !== target.settlement_id,
      );
    }
  },
);

// T122 `"{使用者}" 記下一筆沒有指定往來的收回款項 {金額}`
// 以空白 debtId 呼叫 settlements endpoint；保留回應並確認任何往來都沒有改變。
When(
  "{string} 記下一筆沒有指定往來的收回款項 {amount}",
  async function (this: LedgerWorld, userName: string, amount: number) {
    const user = await this.user(userName);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", "/debts/%20/settlements", {
      cookie: user.cookie,
      body: { amount, settledOn: "2026-11-25" },
    });

    assert.deepEqual(
      (await takeSnapshot(user.ledgerId)).debts,
      before.debts,
      "未指定往來目標的收回款項不得修改任何往來",
    );
  },
);

// T117 `"{使用者}" 刪除 "{對象}" 那筆 "{項目}" 代墊`
// 代墊分攤產生的非手動往來不可單獨刪除；DELETE 後確認往來、交易、分攤與結清完全不變。
When(
  "{string} 刪除 {string} 那筆 {string} 代墊",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, title: string) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `world.transactions 沒有代墊付款「${title}」`);

    const counterpartyId = this.counterparties[counterpartyName]?.id;
    const [debt] = await query<{
      debt_id: string;
      counterparty_id: string;
      source_transaction_id: string | null;
      source_refund_id: string | null;
      version: number;
    }>(
      `SELECT d.debt_id, d.counterparty_id, d.source_transaction_id, d.source_refund_id, d.version
         FROM debts d
         JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.source_transaction_id = $2
          AND d.direction = 'advanced' AND c.name = $3
          AND ($4::uuid IS NULL OR d.counterparty_id = $4)
        ORDER BY d.created_at DESC LIMIT 1`,
      [user.ledgerId, transaction.id, counterpartyName, counterpartyId ?? null],
    );
    assert.ok(debt, `找不到「${title}」由「${counterpartyName}」產生的代墊往來`);
    assert.equal(debt.source_transaction_id, transaction.id, "代墊往來必須連到原付款");
    assert.equal(debt.source_refund_id, null, "此往來不可由退款產生");

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("DELETE", `/debts/${debt.debt_id}`, {
      cookie: user.cookie,
      ifMatch: debt.version,
    });

    assert.ok(
      this.lastResponse.status >= 400,
      `代墊分攤產生的非手動往來不可單獨刪除，實際回應 ${this.lastResponse.status}：${JSON.stringify(this.lastResponse.body)}`,
    );
    assert.deepEqual(
      await takeSnapshot(user.ledgerId),
      before,
      `刪除「${title}」代墊往來遭拒後交易、分攤及往來資料應不變`,
    );

    const [debtAfter] = await query<{
      counterparty_id: string;
      source_transaction_id: string | null;
      source_refund_id: string | null;
      version: number;
    }>(
      `SELECT counterparty_id, source_transaction_id, source_refund_id, version
         FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debt.debt_id],
    );
    assert.deepEqual(
      debtAfter,
      {
        counterparty_id: debt.counterparty_id,
        source_transaction_id: debt.source_transaction_id,
        source_refund_id: debt.source_refund_id,
        version: debt.version,
      },
      `刪除遭拒後「${title}」代墊往來關聯及版本應不變`,
    );
  },
);

// T118 `"{使用者}" 在 {日期} 對 "{對象}" 那筆借出收回款項 {金額}`
// 對方向 lent 的手動往來新增結清；遭拒時往來與結清歷史不變，收回不影響收支。
When(
  "{string} 在 {date} 對 {string} 那筆借出收回款項 {amount}",
  async function (
    this: LedgerWorld,
    userName: string,
    settledOn: string,
    counterpartyName: string,
    amount: number,
  ) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的往來`);

    const [debt] = await query<{
      debt_id: string;
      version: number;
      original_amount: number;
      occurred_on: string;
    }>(
      `SELECT debt_id, version, original_amount, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on
         FROM debts
        WHERE ledger_id = $1 AND direction = 'lent' AND debt_id = ANY($2::uuid[])
        ORDER BY occurred_on DESC, created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的借出往來`);
    const debtRef = refs.find((ref) => ref.id === debt.debt_id);
    assert.ok(debtRef, `world.debts 中找不到借出 ${debt.debt_id}`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const settlementsBefore = await query<{
      settlement_id: string;
      settled_on: string;
      amount: number;
    }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debt.debt_id],
    );

    this.lastResponse = await apiRequest("POST", `/debts/${debt.debt_id}/settlements`, {
      cookie: user.cookie,
      ifMatch: debt.version,
      body: { amount, settledOn },
    });

    const settlementsAfter = await query<{
      settlement_id: string;
      settled_on: string;
      amount: number;
    }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debt.debt_id],
    );
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.equal(settlementsAfter.length, settlementsBefore.length + 1, "收回借出成功時應新增一筆結清");
      assert.ok(
        settlementsAfter.some(
          (row) =>
            !settlementsBefore.some((old) => old.settlement_id === row.settlement_id) &&
            row.settled_on === settledOn &&
            row.amount === amount,
        ),
        "新增的結清日期與金額應符合請求",
      );
      assert.deepEqual((await takeSnapshot(user.ledgerId)).transactions, before.transactions, "收回借出不得新增或修改收支");
      const [afterDebt] = await query<{ version: number }>(
        `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, debt.debt_id],
      );
      assert.ok(afterDebt, "收回後借出往來應保留");
      debtRef.version = afterDebt.version;
      const prior = this.settlements[counterpartyName];
      assert.ok(prior === undefined || Array.isArray(prior), "借出結清應使用 settlements[對象] 清單");
      const list = prior ?? [];
      const added = settlementsAfter.find((row) => !settlementsBefore.some((old) => old.settlement_id === row.settlement_id));
      assert.ok(added, "新增的結清資料應存在");
      list.push({ id: added.settlement_id, debtId: debt.debt_id, settledOn, amount, direction: "lent" });
      list.sort((a, b) => String(a.settledOn).localeCompare(String(b.settledOn)));
      this.settlements[counterpartyName] = list;
    } else {
      assert.deepEqual(settlementsAfter, settlementsBefore, "收回借出遭拒後結清歷史應不變");
      const [debtAfter] = await query<{ version: number; original_amount: number }>(
        `SELECT version, original_amount FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, debt.debt_id],
      );
      assert.deepEqual(
        debtAfter,
        { version: debt.version, original_amount: debt.original_amount },
        "收回借出遭拒後本金與往來版本應不變",
      );
      const after = await takeSnapshot(user.ledgerId);
      assert.deepEqual(after.transactions, before.transactions, "收回借出遭拒後交易應不變");
    }
  },
);

// T116 `"{使用者}" 刪除 "{對象}" 那筆借出`
// 以往來目前版本刪除手動借出；成功時只移除該往來，遭拒時借出與結清歷史保持不變。
When(
  "{string} 刪除 {string} 那筆借出",
  async function (this: LedgerWorld, userName: string, counterpartyName: string) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的往來`);

    const [debt] = await query<{
      debt_id: string;
      version: number;
      source_transaction_id: string | null;
      source_refund_id: string | null;
    }>(
      `SELECT debt_id, version, source_transaction_id, source_refund_id
         FROM debts
        WHERE ledger_id = $1 AND direction = 'lent' AND debt_id = ANY($2::uuid[])
        ORDER BY occurred_on DESC, created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的借出往來`);
    assert.equal(debt.source_transaction_id, null, "只能直接刪除手動建立的借出往來");
    assert.equal(debt.source_refund_id, null, "只能直接刪除手動建立的借出往來");

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("DELETE", `/debts/${debt.debt_id}`, {
      cookie: user.cookie,
      ifMatch: debt.version,
    });

    const after = await takeSnapshot(user.ledgerId);
    const [debtAfter] = await query<{ debt_id: string }>(
      `SELECT debt_id FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debt.debt_id],
    );
    const settlementsBefore = before.settlements.filter((row) => row.debt_id === debt.debt_id);
    const settlementsAfter = after.settlements.filter((row) => row.debt_id === debt.debt_id);

    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.equal(debtAfter, undefined, `成功刪除後仍找到「${counterpartyName}」的借出`);
      assert.equal(settlementsBefore.length, 0, "有結清歷史的借出不應成功刪除");
      const expected = structuredClone(before);
      expected.debts = expected.debts.filter((row) => row.debt_id !== debt.debt_id);
      assert.deepEqual(after, expected, "刪除借出後只能移除該筆往來");

      const counterpartyDebts = this.debts[counterpartyName];
      if (counterpartyDebts) {
        for (const [key, ref] of Object.entries(counterpartyDebts)) {
          if (ref.id === debt.debt_id) delete counterpartyDebts[key];
        }
        if (Object.keys(counterpartyDebts).length === 0) delete this.debts[counterpartyName];
      }
    } else {
      assert.ok(debtAfter, `刪除遭拒後「${counterpartyName}」的借出應保留`);
      assert.deepEqual(after, before, `刪除「${counterpartyName}」借出遭拒後帳本內容應不變`);
      assert.deepEqual(settlementsAfter, settlementsBefore, "刪除遭拒後結清歷史應不變");
    }
  },
);

// T115 `"{使用者}" 把 "{對象}" 那筆 "{項目}" 代墊的原始金額改為 {金額}`
// 來源為代墊付款的非手動往來不可單獨修改；送出目前版本並確認任何交易或往來狀態都未變。
When(
  "{string} 把 {string} 那筆 {string} 代墊的原始金額改為 {amount}",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, title: string, amount: number) {
    const user = await this.user(userName);
    const transactionRef = this.transactions[title];
    assert.ok(transactionRef, `world.transactions 沒有代墊付款「${title}」`);

    const counterpartyId = this.counterparties[counterpartyName]?.id;
    const [debt] = await query<{
      debt_id: string;
      counterparty_id: string;
      original_amount: number;
      version: number;
      source_transaction_id: string | null;
      source_refund_id: string | null;
    }>(
      `SELECT d.debt_id, d.counterparty_id, d.original_amount, d.version,
              d.source_transaction_id, d.source_refund_id
         FROM debts d
         JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.source_transaction_id = $2
          AND d.direction = 'advanced' AND c.name = $3
          AND ($4::uuid IS NULL OR d.counterparty_id = $4)
        ORDER BY d.created_at DESC LIMIT 1`,
      [user.ledgerId, transactionRef.id, counterpartyName, counterpartyId ?? null],
    );
    assert.ok(debt, `找不到「${title}」由「${counterpartyName}」產生的代墊往來`);
    assert.ok(debt.source_transaction_id, `代墊往來「${debt.debt_id}」必須連到原付款`);
    assert.equal(debt.source_refund_id, null, `代墊往來「${debt.debt_id}」不應是退款來源`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("PATCH", `/debts/${debt.debt_id}`, {
      cookie: user.cookie,
      ifMatch: debt.version,
      body: { originalAmount: amount },
    });

    assert.ok(
      this.lastResponse.status >= 400,
      `非手動代墊往來不可單獨修改，實際回應 ${this.lastResponse.status}：${JSON.stringify(this.lastResponse.body)}`,
    );
    assert.deepEqual(
      await takeSnapshot(user.ledgerId),
      before,
      `修改「${title}」代墊往來被拒後帳本內容應不變`,
    );

    const [afterDebt] = await query<{ original_amount: number; version: number; source_transaction_id: string | null }>(
      `SELECT original_amount, version, source_transaction_id FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debt.debt_id],
    );
    assert.deepEqual(
      afterDebt,
      {
        original_amount: debt.original_amount,
        version: debt.version,
        source_transaction_id: debt.source_transaction_id,
      },
      `代墊往來「${debt.debt_id}」遭拒後本金、版本與原付款關聯應不變`,
    );
  },
);

// T113 `"{使用者}" 記下一筆沒有指定對象的借出 {金額}`
// POST /debts without counterparty; the ledger remains unchanged and response is saved in world.lastResponse.
When(
  "{string} 記下一筆沒有指定對象的借出 {amount}",
  async function (this: LedgerWorld, userName: string, amount: number) {
    const user = await this.user(userName);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;

    this.lastResponse = await apiRequest("POST", "/debts", {
      cookie: user.cookie,
      body: {
        direction: "lent",
        originalAmount: amount,
        occurredOn: "2026-11-25",
      },
    });

    assert.ok(
      this.lastResponse.status >= 400,
      `未指定對象的借出應被拒絕，實際回應 ${this.lastResponse.status}：${JSON.stringify(this.lastResponse.body)}`,
    );
    assert.deepEqual(
      await takeSnapshot(user.ledgerId),
      before,
      "未指定對象的借出遭拒後帳本內容應不變",
    );
  },
);

// T112 `"{使用者}" 新增另一位也叫 "{對象}" 的對象，並在 {日期} 借給他 {金額}`
// 使用 counterparty.newName，不傳既有對象識別；確認同名第二位與新借出都落在新對象下。
When(
  "{string} 新增另一位也叫 {string} 的對象，並在 {date} 借給他 {amount}",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, occurredOn: string, amount: number) {
    const user = await this.user(userName);
    const beforeCounterparties = await query<{ counterparty_id: string }>(
      `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at, counterparty_id`,
      [user.ledgerId, counterpartyName],
    );
    assert.equal(beforeCounterparties.length, 1, `預期恰有一位「${counterpartyName}」，實際為 ${beforeCounterparties.length} 位`);
    const firstCounterpartyId = beforeCounterparties[0].counterparty_id;

    const beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = beforeSnapshot;
    const response = await apiRequest("POST", "/debts", {
      cookie: user.cookie,
      body: {
        counterparty: { newName: counterpartyName },
        direction: "lent",
        originalAmount: amount,
        occurredOn,
      },
    });
    this.lastResponse = response;
    assert.equal(response.status, 201, `新增同名對象並記錄借出失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const [newDebt] = await query<{
      debt_id: string;
      counterparty_id: string;
      direction: string;
      original_amount: number;
      occurred_on: string;
      version: number;
    }>(
      `SELECT debt_id, counterparty_id, direction::text AS direction, original_amount,
              to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on, version
         FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, response.body?.debtId],
    );
    assert.ok(newDebt, `新增同名對象後找不到借出 ${String(response.body?.debtId)}`);

    const sameNameCounterparties = await query<{ counterparty_id: string }>(
      `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at, counterparty_id`,
      [user.ledgerId, counterpartyName],
    );
    assert.equal(sameNameCounterparties.length, 2, `新增後「${counterpartyName}」應恰有兩位`);
    const secondCounterpartyId = sameNameCounterparties[1].counterparty_id;
    assert.notEqual(secondCounterpartyId, firstCounterpartyId, "第二位同名對象必須使用不同識別");
    assert.deepEqual(
      {
        counterpartyId: newDebt.counterparty_id,
        direction: newDebt.direction,
        originalAmount: newDebt.original_amount,
        occurredOn: newDebt.occurred_on,
      },
      { counterpartyId: secondCounterpartyId, direction: "lent", originalAmount: amount, occurredOn },
      `新增借出應掛在第二位「${counterpartyName}」對象下`,
    );

    const counterpartyKey = `${counterpartyName}（第 2 位）`;
    this.counterparties[counterpartyKey] = { id: secondCounterpartyId };
    const debtsOfSecondCounterparty = (this.debts[counterpartyKey] ??= {});
    let debtKey = `lent:${occurredOn}`;
    for (let suffix = 2; debtKey in debtsOfSecondCounterparty; suffix += 1) debtKey = `lent:${occurredOn}#${suffix}`;
    debtsOfSecondCounterparty[debtKey] = {
      id: newDebt.debt_id,
      version: newDebt.version,
      counterpartyId: secondCounterpartyId,
      direction: "lent",
      occurredOn,
      amount,
    };
  },
);

// T110 `"{使用者}" 記下 {日期} 借給 "{對象}" {金額}，說明 "{說明}"，到期日 {到期日}`
// POST /debts 建立方向 lent 的手動往來；成功核對 debt/counterparty 權威欄位並回寫 world.debts[對象]，失敗確認帳本不變。
When(
  "{string} 記下 {date} 借給 {string} {amount}，說明 {string}，到期日 {date}",
  async function (
    this: LedgerWorld,
    userName: string,
    occurredOn: string,
    counterpartyName: string,
    amount: number,
    description: string,
    dueOn: string,
  ) {
    const user = await this.user(userName);
    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", "/debts", {
      cookie: user.cookie,
      body: {
        counterparty: { newName: counterpartyName },
        direction: "lent",
        originalAmount: amount,
        occurredOn: parseDate(occurredOn),
        description,
        dueOn: parseDate(dueOn),
      },
    });

    if (this.lastResponse.status === 201) {
      const debtId: string | undefined = this.lastResponse.body?.debtId;
      const counterpartyId: string | undefined = this.lastResponse.body?.counterparty?.counterpartyId;
      assert.ok(debtId, `建立借給「${counterpartyName}」的往來回應缺少 debtId`);
      assert.ok(counterpartyId, `建立借給「${counterpartyName}」的往來回應缺少 counterpartyId`);

      const [stored] = await query<{
        counterparty_id: string;
        counterparty_name: string;
        direction: string;
        original_amount: number;
        occurred_on: string;
        due_on: string | null;
        description: string | null;
        manual: boolean;
        version: number;
      }>(
        `SELECT d.counterparty_id, c.name AS counterparty_name, d.direction::text AS direction,
                d.original_amount, to_char(d.occurred_on, 'YYYY-MM-DD') AS occurred_on,
                to_char(d.due_on, 'YYYY-MM-DD') AS due_on, d.description,
                (d.source_transaction_id IS NULL AND d.source_refund_id IS NULL) AS manual, d.version
           FROM debts d JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
          WHERE d.ledger_id = $1 AND d.debt_id = $2`,
        [user.ledgerId, debtId],
      );
      assert.ok(stored, `資料庫找不到借給「${counterpartyName}」的往來`);
      assert.deepEqual(
        {
          counterpartyId: stored.counterparty_id,
          counterpartyName: stored.counterparty_name,
          direction: stored.direction,
          originalAmount: stored.original_amount,
          occurredOn: stored.occurred_on,
          dueOn: stored.due_on,
          description: stored.description,
          manual: stored.manual,
        },
        {
          counterpartyId,
          counterpartyName,
          direction: "lent",
          originalAmount: amount,
          occurredOn,
          dueOn,
          description,
          manual: true,
        },
        `借給「${counterpartyName}」的往來權威狀態不符`,
      );
      assert.equal(this.lastResponse.body.direction, "lent");
      assert.equal(this.lastResponse.body.originalAmount, amount);
      assert.equal(this.lastResponse.body.occurredOn, occurredOn);
      assert.equal(this.lastResponse.body.dueOn, dueOn);
      assert.equal(this.lastResponse.body.description, description);

      this.counterparties[counterpartyName] ??= { id: counterpartyId };
      const debtsOfCounterparty = (this.debts[counterpartyName] ??= {});
      let key = `lent:${occurredOn}`;
      for (let n = 2; key in debtsOfCounterparty; n += 1) key = `lent:${occurredOn}#${n}`;
      debtsOfCounterparty[key] = {
        id: debtId,
        version: stored.version,
        direction: "lent",
        occurredOn,
        dueOn,
        description,
        counterpartyId,
        amount,
      };
    } else {
      assert.ok(this.lastResponse.status >= 400, `新增借出應回傳 201 或錯誤狀態，實際 ${this.lastResponse.status}`);
      assert.deepEqual(
        await takeSnapshot(user.ledgerId),
        before,
        `新增借給「${counterpartyName}」的往來遭拒後帳本內容應不變`,
      );
    }
  },
);

// T109 `"{對象}" 那筆借出已有以下收回紀錄：`
// 依 DataTable 逐列 POST settlement；核對 settlements 權威狀態，並回寫 world.settlements[對象][日期]。
Given(
  "{string} 那筆借出已有以下收回紀錄：",
  async function (this: LedgerWorld, counterpartyName: string, table: DataTable) {
    const user = await this.user();
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的往來，無法設定收回紀錄`);

    const lentDebts = await query<{ debt_id: string; occurred_on: string }>(
      `SELECT debt_id, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on FROM debts
         WHERE ledger_id = $1 AND direction = 'lent' AND debt_id = ANY($2::uuid[])
         ORDER BY occurred_on DESC, created_at DESC`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    const target = lentDebts[0];
    assert.ok(target, `world.debts「${counterpartyName}」中沒有方向 lent 的借出`);
    const debtRef = refs.find((ref) => ref.id === target.debt_id);
    assert.ok(debtRef, `找不到「${counterpartyName}」借出 ${target.debt_id} 的 world ref`);

    const rows = table.hashes().map((row) => ({
      settledOn: parseDate(row["日期"] ?? ""),
      amount: parseAmount(row["金額"] ?? ""),
    }));
    assert.ok(rows.length > 0, "收回紀錄 DataTable 不可為空");

    const beforeRows = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, target.debt_id],
    );
    const beforeIds = new Set(beforeRows.map((row) => row.settlement_id));

    for (const row of rows) {
      const response = await apiRequest("POST", `/debts/${target.debt_id}/settlements`, {
        cookie: user.cookie,
        body: { amount: row.amount, settledOn: row.settledOn },
      });
      assert.equal(
        response.status,
        201,
        `記錄「${counterpartyName}」於 ${row.settledOn} 收回款項失敗（${response.status}）：${JSON.stringify(response.body)}`,
      );
    }

    const storedRows = await query<{ settlement_id: string; settled_on: string; amount: number }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, created_at`,
      [user.ledgerId, target.debt_id],
    );
    const added = storedRows.filter((row) => !beforeIds.has(row.settlement_id));
    assert.deepEqual(
      added.map((row) => ({ date: row.settled_on, amount: row.amount })),
      rows.map((row) => ({ date: row.settledOn, amount: row.amount })),
      `「${counterpartyName}」新增的收回紀錄與 DataTable 不符`,
    );

    const [updatedDebt] = await query<{ version: number }>(
      `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, target.debt_id],
    );
    assert.ok(updatedDebt, `找不到「${counterpartyName}」收回後的借出`);
    debtRef.version = updatedDebt.version;

    const previous = this.settlements[counterpartyName];
    const byDate: Record<string, Ref> =
      Array.isArray(previous)
        ? Object.fromEntries(previous.map((item) => [String(item.settledOn), item]))
        : (previous ?? {});
    for (const row of added) {
      const entry = { id: row.settlement_id, debtId: target.debt_id, settledOn: row.settled_on, amount: row.amount, direction: "lent" };
      const key = row.settled_on in byDate ? `${row.settled_on}#${row.settlement_id}` : row.settled_on;
      byDate[key] = entry;
    }
    this.settlements[counterpartyName] = byDate;
  },
);

// T111 `"{使用者}" 記下 {日期} 向 "{對象}" 借 {金額}`
// 建立方向 borrowed 的手動往來；核對 debts 權威列且不產生 transactions，回寫 world.debts[對象]。
When(
  "{string} 記下 {date} 向 {string} 借 {amount}",
  async function (this: LedgerWorld, userName: string, occurredOnText: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const occurredOn = parseDate(occurredOnText);
    const counterpartyId = await ensureCounterparty(user.ledgerId, counterpartyName);
    this.counterparties[counterpartyName] ??= { id: counterpartyId };

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    this.lastResponse = await apiRequest("POST", "/debts", {
      cookie: user.cookie,
      body: {
        counterparty: { counterpartyId },
        direction: "borrowed",
        originalAmount: amount,
        occurredOn,
      },
    });

    assert.equal(
      this.lastResponse.status,
      201,
      `新增向「${counterpartyName}」借入失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );
    const debtId: string | undefined = this.lastResponse.body?.debtId;
    const responseCounterpartyId: string | undefined = this.lastResponse.body?.counterparty?.counterpartyId;
    assert.ok(debtId, `新增向「${counterpartyName}」借入的回應缺少 debtId`);
    assert.equal(responseCounterpartyId, counterpartyId, `新增借入的回應對象不符`);

    const [stored] = await query<{
      counterparty_id: string;
      direction: string;
      original_amount: number;
      occurred_on: string;
      version: number;
      manual: boolean;
    }>(
      `SELECT d.counterparty_id, d.direction::text AS direction, d.original_amount,
              to_char(d.occurred_on, 'YYYY-MM-DD') AS occurred_on, d.version,
              (d.source_transaction_id IS NULL AND d.source_refund_id IS NULL) AS manual
         FROM debts d WHERE d.ledger_id = $1 AND d.debt_id = $2`,
      [user.ledgerId, debtId],
    );
    assert.ok(stored, `資料庫找不到向「${counterpartyName}」借入的往來`);
    assert.deepEqual(
      {
        counterpartyId: stored.counterparty_id,
        direction: stored.direction,
        originalAmount: stored.original_amount,
        occurredOn: stored.occurred_on,
        manual: stored.manual,
      },
      { counterpartyId, direction: "borrowed", originalAmount: amount, occurredOn, manual: true },
      `向「${counterpartyName}」借入的權威資料不符`,
    );

    const after = await takeSnapshot(user.ledgerId);
    assert.deepEqual(after.transactions, before.transactions, "記錄借入不得新增收支交易");

    const debtsOfCounterparty = (this.debts[counterpartyName] ??= {});
    let key = `borrowed:${occurredOn}`;
    for (let n = 2; key in debtsOfCounterparty; n += 1) key = `borrowed:${occurredOn}#${n}`;
    debtsOfCounterparty[key] = {
      id: debtId,
      version: stored.version,
      direction: "borrowed",
      occurredOn,
      counterpartyId,
      amount,
    };
  },
);

// T114 `"{使用者}" 把 "{對象}" 那筆借出的原始金額改為 {金額}`
// 以目前版本 PATCH 手動借出；成功更新本金且保留結清歷史，失敗時往來與結清均不變。
When(
  "{string} 把 {string} 那筆借出的原始金額改為 {amount}",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, amount: number) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的往來`);

    const [beforeDebt] = await query<{
      debt_id: string;
      original_amount: number;
      version: number;
    }>(
      `SELECT debt_id, original_amount, version FROM debts
         WHERE ledger_id = $1 AND direction = 'lent' AND debt_id = ANY($2::uuid[])
         ORDER BY occurred_on DESC, created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    assert.ok(beforeDebt, `找不到「${counterpartyName}」的手動借出往來`);
    const debtRef = refs.find((ref) => ref.id === beforeDebt.debt_id);
    assert.ok(debtRef, `world.debts 中找不到借出 ${beforeDebt.debt_id}`);

    const settlementsBefore = await query(
      `SELECT settlement_id, settled_on, amount, created_at, updated_at
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settlement_id`,
      [user.ledgerId, beforeDebt.debt_id],
    );
    const snapshotBefore = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = snapshotBefore;
    this.lastResponse = await apiRequest("PATCH", `/debts/${beforeDebt.debt_id}`, {
      cookie: user.cookie,
      ifMatch: beforeDebt.version,
      body: { originalAmount: amount },
    });

    const [afterDebt] = await query<{
      original_amount: number;
      version: number;
    }>(
      `SELECT original_amount, version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, beforeDebt.debt_id],
    );
    const settlementsAfter = await query(
      `SELECT settlement_id, settled_on, amount, created_at, updated_at
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settlement_id`,
      [user.ledgerId, beforeDebt.debt_id],
    );

    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.ok(afterDebt, `成功修改後找不到「${counterpartyName}」的借出`);
      assert.equal(afterDebt.original_amount, amount, `「${counterpartyName}」的借出原始金額未更新`);
      assert.equal(afterDebt.version, beforeDebt.version + 1, "修改借出原始金額後版本應遞增");
      assert.deepEqual(settlementsAfter, settlementsBefore, "修改借出原始金額不得改動結清歷史");
      debtRef.version = afterDebt.version;
      debtRef.amount = amount;
    } else {
      assert.deepEqual(
        await takeSnapshot(user.ledgerId),
        snapshotBefore,
        `修改「${counterpartyName}」借出被拒後往來與結清歷史應不變`,
      );
      assert.deepEqual(afterDebt, beforeDebt && { original_amount: beforeDebt.original_amount, version: beforeDebt.version });
      assert.deepEqual(settlementsAfter, settlementsBefore, "遭拒後結清歷史應不變");
    }
  },
);

// T121 `"{使用者}" 在 {日期} 對 "{對象}" 那筆 "{項目}" 代付歸還款項 {金額}`
// 對他人代付產生的 paid_by_other 往來新增結清；確認原交易不變且不重複計入收支。
When(
  "{string} 在 {date} 對 {string} 那筆 {string} 代付歸還款項 {amount}",
  async function (
    this: LedgerWorld,
    userName: string,
    settledOn: string,
    counterpartyName: string,
    title: string,
    amount: number,
  ) {
    const user = await this.user(userName);
    const debtRef = this.debts[title]?.[counterpartyName];
    assert.ok(debtRef, `world.debts 沒有「${title}」對「${counterpartyName}」的往來`);

    const [debtBefore] = await query<{
      direction: string;
      version: number;
      source_transaction_id: string | null;
    }>(
      `SELECT direction::text AS direction, version, source_transaction_id
         FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debtRef.id],
    );
    assert.ok(debtBefore, `資料庫找不到「${title}」對「${counterpartyName}」的往來`);
    assert.equal(debtBefore.direction, "paid_by_other", `「${title}」對「${counterpartyName}」應為他人代付往來`);
    assert.ok(debtBefore.source_transaction_id, `「${title}」的他人代付往來應連到原交易`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const settlementsBefore = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debtRef.id],
    );

    this.lastResponse = await apiRequest("POST", `/debts/${debtRef.id}/settlements`, {
      cookie: user.cookie,
      ifMatch: debtBefore.version,
      body: { amount, settledOn },
    });

    const settlementsAfter = await query<{
      settlement_id: string;
      settled_on: string;
      amount: number;
    }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debtRef.id],
    );
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      const beforeIds = new Set(settlementsBefore.map((row) => row.settlement_id));
      const added = settlementsAfter.filter((row) => !beforeIds.has(row.settlement_id));
      assert.equal(added.length, 1, `歸還「${title}」代付應新增一筆結清`);
      assert.deepEqual(
        { settledOn: added[0].settled_on, amount: added[0].amount },
        { settledOn, amount },
        `「${title}」代付歸還日期與金額應符合請求`,
      );
      const after = await takeSnapshot(user.ledgerId);
      assert.deepEqual(after.transactions, before.transactions, `歸還「${title}」代付不得改動或重複計入原交易`);
      const [debtAfter] = await query<{ version: number; source_transaction_id: string | null }>(
        `SELECT version, source_transaction_id FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, debtRef.id],
      );
      assert.ok(debtAfter, `歸還「${title}」代付後往來應保留`);
      assert.equal(debtAfter.source_transaction_id, debtBefore.source_transaction_id, "歸還不得改變原交易關聯");
      assert.ok(debtAfter.version > debtBefore.version, "代付歸還後往來版本應遞增");
      debtRef.version = debtAfter.version;
    } else {
      assert.deepEqual(settlementsAfter, settlementsBefore, `歸還「${title}」代付遭拒後結清歷史應不變`);
      assert.deepEqual(await takeSnapshot(user.ledgerId), before, `歸還「${title}」代付遭拒後帳本應不變`);
    }
  },
);

// T119 `"{使用者}" 在 {日期} 對 "{對象}" 那筆借入歸還款項 {金額}`
// 對方向 borrowed 的往來新增結清；成功新增 settlement，且歸還本金不建立收支交易。
When(
  "{string} 在 {date} 對 {string} 那筆借入歸還款項 {amount}",
  async function (
    this: LedgerWorld,
    userName: string,
    settledOn: string,
    counterpartyName: string,
    amount: number,
  ) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的借入往來`);

    const [debt] = await query<{
      debt_id: string;
      version: number;
      original_amount: number;
    }>(
      `SELECT debt_id, version, original_amount FROM debts
         WHERE ledger_id = $1 AND direction = 'borrowed' AND debt_id = ANY($2::uuid[])
         ORDER BY occurred_on DESC, created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id)],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的借入往來`);
    const debtRef = refs.find((ref) => ref.id === debt.debt_id);
    assert.ok(debtRef, `world.debts 中找不到借入 ${debt.debt_id}`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const settlementsBefore = await query<{ settlement_id: string }>(
      `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debt.debt_id],
    );

    this.lastResponse = await apiRequest("POST", `/debts/${debt.debt_id}/settlements`, {
      cookie: user.cookie,
      ifMatch: debt.version,
      body: { amount, settledOn },
    });

    const settlementsAfter = await query<{
      settlement_id: string;
      settled_on: string;
      amount: number;
    }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debt.debt_id],
    );
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      const beforeIds = new Set(settlementsBefore.map((row) => row.settlement_id));
      const added = settlementsAfter.filter((row) => !beforeIds.has(row.settlement_id));
      assert.equal(added.length, 1, "歸還借入成功時應新增一筆結清");
      assert.deepEqual(
        { settledOn: added[0].settled_on, amount: added[0].amount },
        { settledOn, amount },
        "新增的借入歸還日期與金額應符合請求",
      );
      assert.deepEqual((await takeSnapshot(user.ledgerId)).transactions, before.transactions, "歸還借入不得新增或修改收支");
      const [afterDebt] = await query<{ version: number }>(
        `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, debt.debt_id],
      );
      assert.ok(afterDebt, "借入結清後往來應保留");
      debtRef.version = afterDebt.version;
    } else {
      assert.deepEqual(settlementsAfter, settlementsBefore, "借入歸還遭拒後結清歷史應不變");
      assert.deepEqual(await takeSnapshot(user.ledgerId), before, "借入歸還遭拒後帳本應不變");
    }
  },
);

// T120 `"{使用者}" 在 {日期} 對 "{對象}" 那筆 "{項目}" 代墊收回款項 {金額}`
// 對代墊付款產生的 advanced 往來新增結清；此操作只改往來與結清，不改原交易。
When(
  "{string} 在 {date} 對 {string} 那筆 {string} 代墊收回款項 {amount}",
  async function (
    this: LedgerWorld,
    userName: string,
    settledOnText: string,
    counterpartyName: string,
    title: string,
    amount: number,
  ) {
    const user = await this.user(userName);
    const transaction = this.transactions[title];
    assert.ok(transaction, `world.transactions 沒有代墊付款「${title}」`);
    const debtRef = this.debts[title]?.[counterpartyName];
    assert.ok(debtRef, `world.debts 沒有「${title}」對「${counterpartyName}」的代墊往來`);
    const settledOn = parseDate(settledOnText);

    const [debt] = await query<{
      debt_id: string;
      direction: string;
      source_transaction_id: string | null;
      version: number;
    }>(
      `SELECT debt_id, direction::text AS direction, source_transaction_id, version
         FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debtRef.id],
    );
    assert.ok(debt, `資料庫找不到「${title}」對「${counterpartyName}」的代墊往來`);
    assert.equal(debt.direction, "advanced", "結清目標必須是代墊付款產生的 advanced 往來");
    assert.equal(debt.source_transaction_id, transaction.id, "代墊往來必須連到該筆原付款");

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const detailBefore = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
    assert.equal(detailBefore.status, 200, `取得「${title}」對「${counterpartyName}」的往來失敗（${detailBefore.status}）`);
    const remainingBefore: number = detailBefore.body.remainingAmount;

    const settlementIdsBefore = new Set(
      (
        await query<{ settlement_id: string }>(
          `SELECT settlement_id FROM settlements WHERE ledger_id = $1 AND debt_id = $2`,
          [user.ledgerId, debt.debt_id],
        )
      ).map((row) => row.settlement_id),
    );
    this.lastResponse = await apiRequest("POST", `/debts/${debt.debt_id}/settlements`, {
      cookie: user.cookie,
      body: { amount, settledOn },
    });
    assert.equal(
      this.lastResponse.status,
      201,
      `收回「${title}」對「${counterpartyName}」的代墊失敗（${this.lastResponse.status}）：${JSON.stringify(this.lastResponse.body)}`,
    );

    const settlementRows = await query<{ settlement_id: string; settled_on: string; amount: number }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debt.debt_id],
    );
    const added = settlementRows.filter((row) => !settlementIdsBefore.has(row.settlement_id));
    assert.equal(added.length, 1, `收回「${title}」代墊應新增一筆結清`);
    assert.deepEqual(
      { settledOn: added[0].settled_on, amount: added[0].amount },
      { settledOn, amount },
      `「${title}」對「${counterpartyName}」的結清日期與金額不符`,
    );
    assert.equal(
      this.lastResponse.body.remainingAmount,
      remainingBefore - amount,
      `收回「${title}」代墊後剩餘金額不符`,
    );
    assert.deepEqual(
      (await takeSnapshot(user.ledgerId)).transactions,
      before.transactions,
      `收回「${title}」代墊不得修改原交易`,
    );

    const [updatedDebt] = await query<{ version: number }>(
      `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
      [user.ledgerId, debt.debt_id],
    );
    assert.ok(updatedDebt, `結清後「${title}」代墊往來應保留`);
    debtRef.version = updatedDebt.version;
    const existing = this.settlements[title];
    assert.ok(existing === undefined || !Array.isArray(existing), `world.settlements「${title}」不是代墊結清對照`);
    const byCounterparty: Record<string, Ref> = existing ?? {};
    byCounterparty[counterpartyName] = {
      id: added[0].settlement_id,
      debtId: debt.debt_id,
      settledOn,
      amount,
      direction: "advanced",
    };
    this.settlements[title] = byCounterparty;
  },
);

// T123 `"{使用者}" 把 "{對象}" 那筆借出 {日期} 的收回金額改為 {金額}`
// 以往來目前版本修改指定日期的結清；成功時重算剩餘，失敗時結清歷史與剩餘不變。
When(
  "{string} 把 {string} 那筆借出 {date} 的收回金額改為 {amount}",
  async function (
    this: LedgerWorld,
    userName: string,
    counterpartyName: string,
    settledOnText: string,
    amount: number,
  ) {
    const user = await this.user(userName);
    const settledOn = parseDate(settledOnText);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的借出往來`);

    const [debt] = await query<{ debt_id: string; version: number }>(
      `SELECT d.debt_id, d.version
         FROM debts d JOIN counterparties c
           ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.direction = 'lent' AND d.debt_id = ANY($2::uuid[])
          AND c.name = $3 AND d.source_transaction_id IS NULL AND d.source_refund_id IS NULL
        ORDER BY d.occurred_on DESC, d.created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id), counterpartyName],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的手動借出往來`);
    const debtRef = refs.find((ref) => ref.id === debt.debt_id);
    assert.ok(debtRef, `world.debts 中找不到借出 ${debt.debt_id}`);

    const [settlement] = await query<{ settlement_id: string; amount: number }>(
      `SELECT settlement_id, amount FROM settlements
        WHERE ledger_id = $1 AND debt_id = $2 AND settled_on = $3::date
        ORDER BY created_at DESC LIMIT 1`,
      [user.ledgerId, debt.debt_id, settledOn],
    );
    assert.ok(settlement, `找不到「${counterpartyName}」於 ${settledOn} 的收回紀錄`);

    const before = await takeSnapshot(user.ledgerId);
    this.beforeSnapshot = before;
    const historyBefore = await query<{ settlement_id: string; settled_on: string; amount: number }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debt.debt_id],
    );
    const detailBefore = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
    assert.equal(detailBefore.status, 200, `取得「${counterpartyName}」借出明細失敗（${detailBefore.status}）`);
    const remainingBefore: number = detailBefore.body.remainingAmount;

    this.lastResponse = await apiRequest("PATCH", `/debts/${debt.debt_id}/settlements/${settlement.settlement_id}`, {
      cookie: user.cookie,
      ifMatch: debt.version,
      body: { amount },
    });

    const historyAfter = await query<{ settlement_id: string; settled_on: string; amount: number }>(
      `SELECT settlement_id, to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debt.debt_id],
    );
    if (this.lastResponse.status >= 200 && this.lastResponse.status < 300) {
      assert.equal(this.lastResponse.status, 200, `修改收回紀錄應回傳 200，實際 ${this.lastResponse.status}`);
      const expectedHistory = historyBefore.map((row) =>
        row.settlement_id === settlement.settlement_id ? { ...row, amount } : row,
      );
      assert.deepEqual(historyAfter, expectedHistory, "修改收回金額後結清歷史不符");
      const detailAfter = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
      assert.equal(detailAfter.status, 200, `重新讀取「${counterpartyName}」借出明細失敗`);
      assert.equal(detailAfter.body.remainingAmount, remainingBefore + settlement.amount - amount, "修改收回金額後剩餘應重新計算");
      const [updatedDebt] = await query<{ version: number }>(
        `SELECT version FROM debts WHERE ledger_id = $1 AND debt_id = $2`,
        [user.ledgerId, debt.debt_id],
      );
      assert.ok(updatedDebt, `找不到修改收回紀錄後的「${counterpartyName}」借出`);
      debtRef.version = updatedDebt.version;
    } else {
      assert.deepEqual(await takeSnapshot(user.ledgerId), before, "修改收回紀錄遭拒後帳本應不變");
      assert.deepEqual(historyAfter, historyBefore, "修改收回紀錄遭拒後結清歷史應不變");
      const detailAfter = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
      assert.equal(detailAfter.status, 200, `重新讀取「${counterpartyName}」借出明細失敗`);
      assert.equal(detailAfter.body.remainingAmount, remainingBefore, "修改收回紀錄遭拒後剩餘金額應不變");
    }
  },
);

// T124 `"{使用者}" 修改 "{對象}" 那筆借出一筆不存在的收回紀錄`
// 以有效的手動借出往來與目前版本呼叫 PATCH 隨機 settlementId，確認不存在的子資源拒絕且快照可供共用 Then 比對。
When(
  "{string} 修改 {string} 那筆借出一筆不存在的收回紀錄",
  async function (this: LedgerWorld, userName: string, counterpartyName: string) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的借出往來`);
    const [debt] = await query<{ debt_id: string; version: number }>(
      `SELECT d.debt_id, d.version
         FROM debts d JOIN counterparties c
           ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.direction = 'lent' AND d.debt_id = ANY($2::uuid[])
          AND c.name = $3 AND d.source_transaction_id IS NULL AND d.source_refund_id IS NULL
        ORDER BY d.occurred_on DESC, d.created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id), counterpartyName],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的手動借出往來`);
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("PATCH", `/debts/${debt.debt_id}/settlements/${randomUUID()}`, {
      cookie: user.cookie,
      ifMatch: debt.version,
      body: { amount: 1 },
    });
  },
);

// T129 `"{使用者}" 查看 "{對象}" 那筆借出的明細`
// 依 world.debts[對象] 找到該使用者的手動 lent debt，GET /debts/{debtId} 並回寫完整回應。
When(
  "{string} 查看 {string} 那筆借出的明細",
  async function (this: LedgerWorld, userName: string, counterpartyName: string) {
    const user = await this.user(userName);
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的借出往來`);

    const [debt] = await query<{ debt_id: string }>(
      `SELECT d.debt_id
         FROM debts d JOIN counterparties c
           ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.direction = 'lent' AND d.debt_id = ANY($2::uuid[])
          AND c.name = $3 AND d.source_transaction_id IS NULL AND d.source_refund_id IS NULL
        ORDER BY d.occurred_on DESC, d.created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id), counterpartyName],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的手動借出往來`);

    this.lastResponse = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
  },
);

// T131 `"{使用者}" 查看一筆不存在的往來明細`
// 以隨機 UUID 呼叫 GET /debts/{debtId}，操作前取帳本快照並回寫 world.lastResponse。
When("{string} 查看一筆不存在的往來明細", async function (this: LedgerWorld, userName: string) {
  const user = await this.user(userName);
  this.beforeSnapshot = await takeSnapshot(user.ledgerId);
  this.lastResponse = await apiRequest("GET", `/debts/${randomUUID()}`, { cookie: user.cookie });
});

// T130 `"{使用者}" 查看 "{對象}" 那筆 "{項目}" 代墊的明細`
// 依 world.debts[項目][對象] 找到代墊往來，GET /debts/{debtId} 並回寫完整回應。
When(
  "{string} 查看 {string} 那筆 {string} 代墊的明細",
  async function (this: LedgerWorld, userName: string, counterpartyName: string, title: string) {
    const user = await this.user(userName);
    const debtRef = this.debts[title]?.[counterpartyName];
    assert.ok(debtRef, `world.debts 沒有「${title}」對「${counterpartyName}」的代墊往來`);

    const transactionRef = this.transactions[title];
    assert.ok(transactionRef, `world.transactions 沒有代墊付款「${title}」`);
    const [debt] = await query<{ debt_id: string }>(
      `SELECT debt_id FROM debts
        WHERE ledger_id = $1 AND debt_id = $2 AND source_transaction_id = $3 AND direction = 'advanced'`,
      [user.ledgerId, debtRef.id, transactionRef.id],
    );
    assert.ok(debt, `找不到「${title}」為「${counterpartyName}」產生的代墊往來`);

    this.lastResponse = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
  },
);

// T132 `"{對象}" 那筆借出的結清歷史如下：`
// 再讀 GET /debts/{debtId}，並以 API 與 settlements 權威列逐日逐金額核對 DataTable。
Then(
  "{string} 那筆借出的結清歷史如下：",
  async function (this: LedgerWorld, counterpartyName: string, table: DataTable) {
    const user = await this.user();
    const refs = Object.values(this.debts[counterpartyName] ?? {});
    assert.ok(refs.length > 0, `world.debts 沒有「${counterpartyName}」的借出往來`);

    const [debt] = await query<{ debt_id: string }>(
      `SELECT d.debt_id
         FROM debts d JOIN counterparties c
           ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
        WHERE d.ledger_id = $1 AND d.direction = 'lent' AND d.debt_id = ANY($2::uuid[])
          AND c.name = $3 AND d.source_transaction_id IS NULL AND d.source_refund_id IS NULL
        ORDER BY d.occurred_on DESC, d.created_at DESC LIMIT 1`,
      [user.ledgerId, refs.map((ref) => ref.id), counterpartyName],
    );
    assert.ok(debt, `找不到「${counterpartyName}」的手動借出往來`);

    const expected = table.hashes().map((row) => ({
      settledOn: parseDate(row["日期"]),
      amount: parseAmount(row["金額"]),
    }));
    const response = await apiRequest("GET", `/debts/${debt.debt_id}`, { cookie: user.cookie });
    this.lastResponse = response;
    assert.equal(response.status, 200, `重新讀取「${counterpartyName}」借出明細失敗（${response.status}）`);
    const apiHistory = (response.body.settlements as Array<{ settledOn: string; amount: number }>)
      .map((row) => ({ settledOn: row.settledOn, amount: Number(row.amount) }))
      .sort((a, b) => a.settledOn.localeCompare(b.settledOn));
    assert.deepEqual(apiHistory, expected, `GET /debts/${debt.debt_id} 的結清歷史與表格不符`);

    const stored = await query<{ settled_on: string; amount: number }>(
      `SELECT to_char(settled_on, 'YYYY-MM-DD') AS settled_on, amount
         FROM settlements WHERE ledger_id = $1 AND debt_id = $2 ORDER BY settled_on, settlement_id`,
      [user.ledgerId, debt.debt_id],
    );
    assert.deepEqual(
      stored.map((row) => ({ settledOn: row.settled_on, amount: Number(row.amount) })),
      expected,
      `往來「${counterpartyName}」的 settlements 權威資料與表格不符`,
    );
  },
);

// T133 `往來明細顯示原始金額 {原始金額}、已結清 {已結清}、退款抵減 {退款抵減}、剩餘 {剩餘}`
// 核對 lastResponse 的四個金額，並由 debts、settlements、refund_allocations 重算權威金額。
Then(
  "往來明細顯示原始金額 {amount}、已結清 {amount}、退款抵減 {amount}、剩餘 {amount}",
  async function (
    this: LedgerWorld,
    originalAmount: number,
    settledAmount: number,
    refundOffsetAmount: number,
    remainingAmount: number,
  ) {
    const response = this.lastResponse;
    assert.ok(response, "尚未讀取往來明細");
    assert.equal(response.status, 200, `取得往來明細失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const debtId: string = response.body.debtId;
    assert.ok(debtId, `往來明細缺少 debtId：${JSON.stringify(response.body)}`);

    assert.deepEqual(
      {
        originalAmount: Number(response.body.originalAmount),
        settledAmount: Number(response.body.settledAmount),
        refundOffsetAmount: Number(response.body.refundOffsetAmount),
        remainingAmount: Number(response.body.remainingAmount),
      },
      { originalAmount, settledAmount, refundOffsetAmount, remainingAmount },
      "往來明細回應中的四項金額與預期不符",
    );

    const user = await this.user();
    const [stored] = await query<{
      original_amount: number;
      settled_amount: number;
      refund_offset_amount: number;
    }>(
      `SELECT d.original_amount,
              COALESCE((SELECT SUM(s.amount) FROM settlements s
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
              COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                         WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0)::int AS refund_offset_amount
         FROM debts d
        WHERE d.ledger_id = $1 AND d.debt_id = $2`,
      [user.ledgerId, debtId],
    );
    assert.ok(stored, `資料庫找不到往來「${debtId}」`);
    const authoritative = {
      originalAmount: Number(stored.original_amount),
      settledAmount: Number(stored.settled_amount),
      refundOffsetAmount: Number(stored.refund_offset_amount),
      remainingAmount:
        Number(stored.original_amount) - Number(stored.settled_amount) - Number(stored.refund_offset_amount),
    };
    assert.deepEqual(
      authoritative,
      { originalAmount, settledAmount, refundOffsetAmount, remainingAmount },
      "由 debts、settlements、refund_allocations 重算的往來金額與預期不符",
    );
  },
);

// T135 `往來款如下：`
// 比對 GET /debts 看板的待收回／待歸還列與 DataTable，並以 debts + settlements 重算權威數字。
Then("往來款如下：", async function (this: LedgerWorld, table: DataTable) {
  const response = this.lastResponse;
  assert.ok(response, "尚未讀取往來款");
  assert.equal(response.status, 200, `取得往來款失敗（${response.status}）：${JSON.stringify(response.body)}`);

  type DebtBoardItem = {
    debtId: string;
    counterparty?: { name?: string };
    direction: string;
    originalAmount: number;
    settledAmount: number;
    refundOffsetAmount: number;
    remainingAmount: number;
    occurredOn: string;
    status: string;
  };
  const items = [
    ...((response.body.receivable?.items ?? []) as DebtBoardItem[]),
    ...((response.body.payable?.items ?? []) as DebtBoardItem[]),
  ];
  const directionLabels: Record<string, string> = {
    lent: "借給別人",
    borrowed: "向別人借",
    advanced: "代墊",
    paid_by_other: "他人代付",
    refund_payable: "退款應退還",
  };
  const toRow = (debt: DebtBoardItem) => ({
    counterparty: debt.counterparty?.name ?? "",
    direction: directionLabels[debt.direction] ?? debt.direction,
    originalAmount: Number(debt.originalAmount),
    settledAmount: Number(debt.settledAmount),
    refundOffsetAmount: Number(debt.refundOffsetAmount),
    remainingAmount: Number(debt.remainingAmount),
    occurredOn: debt.occurredOn,
    status: debt.status === "open" ? "未結清" : debt.status === "settled" ? "已結清" : debt.status,
  });
  const sortRows = <T extends { occurredOn: string; counterparty: string; direction: string }>(rows: T[]) =>
    rows.sort((a, b) =>
      `${a.occurredOn}\u0000${a.counterparty}\u0000${a.direction}`.localeCompare(
        `${b.occurredOn}\u0000${b.counterparty}\u0000${b.direction}`,
      ),
    );
  const expected = sortRows(
    table.hashes().map((row) => ({
      counterparty: row["對象"],
      direction: row["方向"],
      originalAmount: parseAmount(row["原始金額"]),
      settledAmount: parseAmount(row["已結清"]),
      refundOffsetAmount: parseAmount(row["退款抵減"]),
      remainingAmount: parseAmount(row["剩餘"]),
      occurredOn: parseDate(row["發生日期"]),
      status: row["狀態"],
    })),
  );
  assert.deepEqual(sortRows(items.map(toRow)), expected, "往來看板的 API 列與 DataTable 不符");

  const user = await this.user();
  const stored = await query<{
    counterparty: string;
    direction: string;
    original_amount: number;
    settled_amount: number;
    refund_offset_amount: number;
    remaining_amount: number;
    occurred_on: string;
    status: string;
  }>(
    `SELECT c.name AS counterparty, d.direction::text AS direction, d.original_amount,
            COALESCE((SELECT SUM(s.amount) FROM settlements s
                       WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
            COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                       WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0)::int AS refund_offset_amount,
            d.original_amount
              - COALESCE((SELECT SUM(s.amount) FROM settlements s
                           WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)
              - COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                           WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0) AS remaining_amount,
            to_char(d.occurred_on, 'YYYY-MM-DD') AS occurred_on,
            CASE WHEN d.original_amount
              - COALESCE((SELECT SUM(s.amount) FROM settlements s
                           WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)
              - COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                           WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0) = 0
              THEN '已結清' ELSE '未結清' END AS status
       FROM debts d
       JOIN counterparties c ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
      WHERE d.ledger_id = $1 AND d.debt_id = ANY($2::uuid[])
       ORDER BY d.occurred_on, c.name, d.direction, d.created_at`,
    [user.ledgerId, items.map((item) => item.debtId)],
  );
  const authoritative = stored.map((row) => ({
    counterparty: row.counterparty,
    direction: directionLabels[row.direction] ?? row.direction,
    originalAmount: Number(row.original_amount),
    settledAmount: Number(row.settled_amount),
    refundOffsetAmount: Number(row.refund_offset_amount),
    remainingAmount: Number(row.remaining_amount),
    occurredOn: row.occurred_on,
    status: row.status,
  }));
  assert.deepEqual(sortRows(authoritative), expected, "debts 與 settlements 重算後的權威列與 DataTable 不符");
});

// T134 `往來明細連回原付款 "{項目}"`
// 明細回應必須指向 world.transactions[項目]，再讀原交易確認該識別仍可查詢。
Then("往來明細連回原付款 {string}", async function (this: LedgerWorld, title: string) {
  const user = await this.user();
  const transactionRef = this.transactions[title];
  assert.ok(transactionRef, `world.transactions 沒有原付款「${title}」`);

  const debtDetail = this.lastResponse;
  assert.ok(debtDetail, "往來明細回應不存在");
  assert.equal(debtDetail.status, 200, `取得往來明細失敗（${debtDetail.status}）`);
  assert.equal(
    debtDetail.body?.sourceTransactionId,
    transactionRef.id,
    `往來明細原付款識別應為 ${transactionRef.id}，實際為 ${debtDetail.body?.sourceTransactionId}`,
  );

  const [linkedDebt] = await query<{ source_transaction_id: string }>(
    `SELECT source_transaction_id FROM debts
      WHERE ledger_id = $1 AND debt_id = $2 AND source_transaction_id = $3`,
    [user.ledgerId, debtDetail.body?.debtId, transactionRef.id],
  );
  assert.ok(linkedDebt, `資料庫往來沒有連回「${title}」的原付款`);
  assert.equal(linkedDebt.source_transaction_id, transactionRef.id);

  const originalTransaction = await apiRequest("GET", `/transactions/${transactionRef.id}`, { cookie: user.cookie });
  assert.equal(
    originalTransaction.status,
    200,
    `以原付款識別重新讀取「${title}」失敗（${originalTransaction.status}）：${JSON.stringify(originalTransaction.body)}`,
  );
  assert.equal(originalTransaction.body?.transactionId, transactionRef.id);
  assert.equal(originalTransaction.body?.title, title);
});

// T137 `待收回如下：`
// 重新讀取 GET /debts?direction=receivable，按對象彙總剩餘並與表格比對，再由待收回類往來重算權威值。
Then("待收回如下：", async function (this: LedgerWorld, table: DataTable) {
  const user = await this.user();
  const response = await apiRequest("GET", "/debts?direction=receivable", { cookie: user.cookie });
  this.lastResponse = response;
  assert.equal(
    response.status,
    200,
    `取得待收回往來失敗（${response.status}）：${JSON.stringify(response.body)}`,
  );

  const expected = table.hashes()
    .map((row) => ({ counterparty: row["對象"], remaining: parseAmount(row["剩餘"]) }))
    .sort((a, b) => a.counterparty.localeCompare(b.counterparty));
  const items = response.body.receivable?.items as Array<{
    counterparty: { name: string };
    remainingAmount: number;
  }>;
  assert.ok(Array.isArray(items), `待收回回應缺少 receivable.items：${JSON.stringify(response.body)}`);
  const apiAggregates = new Map<string, number>();
  for (const item of items) {
    const name = item.counterparty.name;
    apiAggregates.set(name, (apiAggregates.get(name) ?? 0) + Number(item.remainingAmount));
  }
  const actual = [...apiAggregates.entries()]
    .map(([counterparty, remaining]) => ({ counterparty, remaining }))
    .sort((a, b) => a.counterparty.localeCompare(b.counterparty));
  assert.deepEqual(actual, expected, "待收回 API 依對象彙總的剩餘金額與表格不符");

  const authoritative = await query<{ counterparty: string; remaining: number }>(
    `SELECT c.name AS counterparty,
            SUM(d.original_amount
              - COALESCE((SELECT SUM(s.amount) FROM settlements s
                           WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)
              - COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                           WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0))::int AS remaining
       FROM debts d
       JOIN counterparties c
         ON c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id
      WHERE d.ledger_id = $1 AND d.direction IN ('lent', 'advanced')
      GROUP BY c.counterparty_id, c.name
      HAVING SUM(d.original_amount
        - COALESCE((SELECT SUM(s.amount) FROM settlements s
                     WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)
        - COALESCE((SELECT SUM(ra.offset_amount) FROM refund_allocations ra
                     WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0)) > 0
      ORDER BY c.name, c.counterparty_id`,
    [user.ledgerId],
  );
  assert.deepEqual(
    authoritative.map((row) => ({ counterparty: row.counterparty, remaining: Number(row.remaining) })),
    expected,
    "未結清 lent／advanced 往來重算的待收回金額與表格不符",
  );
});

// T136 `往來款的合計為待收回 {待收回}、待歸還 {待歸還}`
// 核對看板 API 合計與依 asOf 從 debts、settlements、refund_allocations 重算的未結清餘額。
Then(
  "往來款的合計為待收回 {amount}、待歸還 {amount}",
  async function (this: LedgerWorld, expectedReceivable: number, expectedPayable: number) {
    const response = this.lastResponse;
    assert.ok(response, "尚未查詢往來款看板");
    assert.equal(response.status, 200, `查詢往來款看板失敗（${response.status}）：${JSON.stringify(response.body)}`);

    const body = response.body;
    const receivableTotal = Number(body?.receivable?.total ?? body?.receivableTotal);
    const payableTotal = Number(body?.payable?.total ?? body?.payableTotal);
    assert.ok(Number.isFinite(receivableTotal), `往來看板缺少待收回合計：${JSON.stringify(body)}`);
    assert.ok(Number.isFinite(payableTotal), `往來看板缺少待歸還合計：${JSON.stringify(body)}`);
    assert.deepEqual(
      { receivable: receivableTotal, payable: payableTotal },
      { receivable: expectedReceivable, payable: expectedPayable },
      "往來看板回應的待收回／待歸還合計與預期不符",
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
                         WHERE s.ledger_id = d.ledger_id AND s.debt_id = d.debt_id), 0)::int AS settled_amount,
              COALESCE((SELECT SUM(ra.offset_amount)
                          FROM refund_allocations ra
                          JOIN refunds r ON r.ledger_id = ra.ledger_id AND r.refund_id = ra.refund_id
                         WHERE ra.ledger_id = d.ledger_id AND ra.debt_id = d.debt_id), 0)::int AS refund_offset_amount
         FROM debts d
        WHERE d.ledger_id = $1`,
      [user.ledgerId],
    );

    let authoritativeReceivable = 0;
    let authoritativePayable = 0;
    for (const row of rows) {
      const remaining =
        Number(row.original_amount) - Number(row.settled_amount) - Number(row.refund_offset_amount);
      if (remaining <= 0) continue;
      if (row.direction === "lent" || row.direction === "advanced") authoritativeReceivable += remaining;
      else if (row.direction === "borrowed" || row.direction === "paid_by_other" || row.direction === "refund_payable") {
        authoritativePayable += remaining;
      }
    }

    assert.deepEqual(
      { receivable: authoritativeReceivable, payable: authoritativePayable },
      { receivable: expectedReceivable, payable: expectedPayable },
      "從往來與結清資料重算的合計不符",
    );
  },
);
