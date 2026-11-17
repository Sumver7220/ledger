import { setWorldConstructor, World, type IWorldOptions } from "@cucumber/cucumber";
import type { ApiResponse } from "./api-client";
import type { Snapshot } from "./snapshot";
import { createTestUser, type TestUser } from "../../shared/users";
import { baseUrl } from "./server";

/** Given 回寫的識別與版本；以句中名稱為鍵。 */
export interface Ref {
  id: string;
  version?: number;
  [extra: string]: unknown;
}

export const DEFAULT_USER = "小安";

// 後端 BDD 的 world：各句 stepdef 依 dsl.md「回寫」欄寫入對應欄位。
export class LedgerWorld extends World {
  users: Record<string, TestUser> = {};
  /** 額外裝置登入取得的 session cookie，以角色名稱保存。 */
  sessions: Record<string, { cookie: string }> = {};
  /** 句中第一次出現的使用者；之後未寫使用者的句子都指他。 */
  currentUserName?: string;

  transactions: Record<string, Ref> = {};
  /** `debts[項目或往來名稱][對象]`。 */
  debts: Record<string, Record<string, Ref>> = {};
  /** 結清回寫：借出／借入為 `settlements[對象]`（依結清日期排列的陣列）；代墊／他人代付為 `settlements[項目][對象]`。 */
  settlements: Record<string, Ref[] | Record<string, Ref>> = {};
  refunds: Record<string, Ref[]> = {};
  budgets: Record<string, Ref> = {};
  plans: Record<string, Ref> = {};
  /** `periods[計畫名稱][月份]`（月份為 `YYYY-MM`）；記錄期識別與 `sequence`。 */
  periods: Record<string, Record<string, Ref>> = {};
  /** 帳單批次識別，以 current、reupload、other 等角色名稱保存。 */
  batches: Record<string, Ref> = {};
  /** 舊 step 定義相容欄位；帳單 DSL 的權威名稱為 batches。 */
  imports: Record<string, Ref> = {};
  /** 合成帳單 CSV 暫存路徑，以付款來源名稱為鍵。 */
  csvFiles: Record<string, string> = {};
  /** 合成備份檔案內容，以 prototype 或 full 為鍵。 */
  backupFiles: { prototype?: string; full?: string } = {};
  /** `importRows[帳單列摘要]`：帳單列識別（`id` = rowId，另帶 `batchId`）。 */
  importRows: Record<string, Ref> = {};
  categories: Record<string, Ref> = {};
  paymentSources: Record<string, Ref> = {};
  counterparties: Record<string, Ref> = {};
  /** 跨入口重送前已保存的回應（狀態碼與本體）；以來源事件識別為鍵。 */
  sourceEventResponses: Record<string, { status: number; body: unknown }> = {};
  /** 帳本（`ledgers.version`）目前版本；設定記帳預設值後回寫。 */
  ledgerVersion?: number;
  /** 各句自訂的暫存值（例如手機讀到的版本、來源事件前次回應）。 */
  memo: Record<string, unknown> = {};
  /** 手機讀到的交易版本；以交易項目名稱為鍵，供後續衝突測試使用。 */
  staleVersion: Record<string, number> = {};
  /** 固定與分期 Given 指定的 Asia/Taipei 測試日期。 */
  today?: string;

  lastResponse?: ApiResponse;
  beforeSnapshot?: Snapshot;

  constructor(options: IWorldOptions) {
    super(options);
  }

  /** 取得（必要時建立）使用者；未指定名稱時用情境中的帳本擁有者，沒有任何使用者時為「小安」。 */
  async user(name?: string): Promise<TestUser> {
    const key = name ?? this.currentUserName ?? DEFAULT_USER;
    if (!this.users[key]) this.users[key] = await createTestUser(baseUrl, key);
    this.currentUserName ??= key;
    return this.users[key];
  }
}

setWorldConstructor(LedgerWorld);
