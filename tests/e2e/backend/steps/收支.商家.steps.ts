// 權威 DSL：specs/truth/features/backend/收支/dsl.md「商家」——代墊付款與他人代付帶商家的句型。
// 驗證交給共用的 `"{項目}" 的明細如下：`（GET /transactions/{id} 與 transactions.merchant）。
import assert from "node:assert/strict";
import { DataTable, When } from "@cucumber/cucumber";
import { apiRequest } from "../support/api-client";
import { takeSnapshot } from "../support/snapshot";
import type { LedgerWorld } from "../support/world";
import { query } from "../../shared/db";
import { parseAmount } from "../../shared/parse";
import { ensureCategory, ensureCounterparty, ensurePaymentSource } from "../../shared/reference-data";

When(
  "{string} 在 {date} 用 {string} 記下代墊付款 {string} 付款合計 {amount}，商家 {string}，分攤如下：",
  async function (this: LedgerWorld, userName: string, transactionDate: string, sourceName: string, title: string, paymentTotal: number, merchant: string, table: DataTable) {
    const user = await this.user(userName);
    const categoryId = await ensureCategory(user.ledgerId, "餐飲", "expense");
    const paymentSourceId = await ensurePaymentSource(user.ledgerId, sourceName);
    let selfShare = 0;
    const shares: { counterparty: { counterpartyId: string } | { newName: string }; amount: number }[] = [];
    for (const row of table.hashes()) {
      const name = row["分攤"].trim(), amount = parseAmount(row["金額"]);
      if (name === "自己") { selfShare = amount; continue; }
      const [existing] = await query<{ counterparty_id: string }>(
        `SELECT counterparty_id FROM counterparties WHERE ledger_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
        [user.ledgerId, name],
      );
      shares.push({ counterparty: existing ? { counterpartyId: existing.counterparty_id } : { newName: name }, amount });
    }
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/split-payments", {
      cookie: user.cookie,
      body: { paymentTotal, selfShare, shares, title, transactionDate, categoryId, paymentSourceId, merchant },
    });
    assert.equal(this.lastResponse.status, 201, `記下代墊付款「${title}」失敗：${JSON.stringify(this.lastResponse.body)}`);
    const [stored] = await query<{ merchant: string | null; version: number }>(
      `SELECT merchant, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, this.lastResponse.body.transactionId],
    );
    assert.equal(stored?.merchant, merchant, `代墊付款「${title}」的商家權威狀態不符`);
    this.transactions[title] = { id: this.lastResponse.body.transactionId, version: stored.version };
  },
);

When(
  "{string} 記下 {string} 在 {date} 替自己付了 {string} {amount}，分類 {string}，商家 {string}",
  async function (this: LedgerWorld, userName: string, payerName: string, transactionDate: string, title: string, amount: number, categoryName: string, merchant: string) {
    const user = await this.user(userName);
    const counterpartyId = await ensureCounterparty(user.ledgerId, payerName);
    const categoryId = await ensureCategory(user.ledgerId, categoryName, "expense");
    this.beforeSnapshot = await takeSnapshot(user.ledgerId);
    this.lastResponse = await apiRequest("POST", "/paid-by-other", {
      cookie: user.cookie,
      body: { payer: { counterpartyId }, amount, title, transactionDate, categoryId, merchant },
    });
    assert.equal(this.lastResponse.status, 201, `記下他人代付「${title}」失敗：${JSON.stringify(this.lastResponse.body)}`);
    const [stored] = await query<{ merchant: string | null; version: number }>(
      `SELECT merchant, version FROM transactions WHERE ledger_id = $1 AND transaction_id = $2`,
      [user.ledgerId, this.lastResponse.body.transactionId],
    );
    assert.equal(stored?.merchant, merchant, `他人代付「${title}」的商家權威狀態不符`);
    this.transactions[title] = { id: this.lastResponse.body.transactionId, version: stored.version };
  },
);
