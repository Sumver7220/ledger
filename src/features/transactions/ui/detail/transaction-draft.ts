import type { Schemas } from "@/contracts";
import { checkAmount } from "@/shared/ui/amount-text";

type Transaction = Schemas["Transaction"];
export type DetailsDraft = {
  baseVersion: number;
  title: string;
  amount: number;
  transactionDate: string;
  categoryId: string | null;
  paymentMethod: string | null;
  paymentSourceId: string | null;
  merchant: string;
  note: string;
  /** 金額欄位目前的原始文字（例如 "0"、""）。amount 只保存最後一個合法值；有這個欄位時以它為準驗證。 */
  amountText?: string;
};

/** 更新金額輸入：原文保留給畫面與驗證，合法時才同步 amount，絕不把非法輸入換成其他數字。 */
export function withAmountInput(draft: DetailsDraft, raw: number | string): DetailsDraft {
  const amountText = String(raw);
  const check = checkAmount(raw);
  return { ...draft, amountText, amount: check.ok ? check.value : draft.amount };
}

/** 送出前驗證的金額：使用畫面上的原文，沒有原文時用草稿金額。 */
export function draftAmountCheck(draft: DetailsDraft) {
  return checkAmount(draft.amountText ?? draft.amount);
}

/** 非法金額尚未修正時也算未儲存的修改，避免離開頁面或重新整理後換回舊金額。 */
export function hasUnsavedDetails(transaction: Transaction, draft: DetailsDraft) {
  if (Object.keys(detailsChanges(transaction, draft)).length > 0) return true;
  return draft.amountText !== undefined && !draftAmountCheck(draft).ok;
}
/** selfShare 與 amounts 保存原始輸入（可能是 "0"、"" 等尚未修正的文字），送出前才驗證。 */
export type SharesDraft = { baseVersion: number; selfShare: number | string; amounts: Record<string, number | string> };
export type StoredTransactionDraft = { schemaVersion: 1; transactionKind: Transaction["kind"] } & (
  { editor: "details"; value: DetailsDraft } | { editor: "shares"; value: SharesDraft }
);

export function transactionDraftKey(userId: string, transactionId: string) {
  return `ledger:transaction-draft:${userId}:${transactionId}`;
}

export function detailsChanges(transaction: Transaction, draft: DetailsDraft) {
  const changes: Record<string, unknown> = {};
  if (draft.amount !== transaction.amount) changes.amount = draft.amount;
  const note = draft.note.trim() || null;
  if (note !== (transaction.note ?? null)) changes.note = note;
  if (transaction.kind !== "paid_by_other") {
    if (draft.title.trim() !== transaction.title) changes.title = draft.title.trim();
    if (draft.transactionDate !== transaction.transactionDate) changes.transactionDate = draft.transactionDate;
    if (draft.categoryId !== (transaction.category?.categoryId ?? null)) changes.categoryId = draft.categoryId;
  }
  // 只有一般收入與一般支出有商家；清空時送 null。
  if (transaction.kind === "income" || transaction.kind === "expense") {
    const merchant = draft.merchant.trim() || null;
    if (merchant !== (transaction.merchant ?? null)) changes.merchant = merchant;
  }
  if (transaction.kind === "expense") {
    if (draft.paymentMethod !== (transaction.paymentMethod ?? null)) changes.paymentMethod = draft.paymentMethod;
    if (draft.paymentSourceId !== (transaction.paymentSource?.paymentSourceId ?? null)) changes.paymentSourceId = draft.paymentSourceId;
  }
  return changes;
}

const sameAmount = (raw: number | string, saved: number) => String(raw).trim() === String(saved);
export function sharesChanged(transaction: Transaction, selfShare: number | string, amounts: Record<string, number | string>) {
  return !sameAmount(selfShare, transaction.amount) || transaction.shares.some((share) => !sameAmount(amounts[share.debtId] ?? share.amount, share.amount));
}
const isAmountInput = (value: unknown) => typeof value === "string" || Number.isFinite(value);

export function readTransactionDraft(raw: string | null, transaction: Transaction): StoredTransactionDraft | null {
  if (!raw) return null;
  try {
    const stored = JSON.parse(raw);
    if (stored?.schemaVersion !== 1 || stored.transactionKind !== transaction.kind || !stored.value || typeof stored.value !== "object") return null;
    const value = stored.value;
    if (!Number.isInteger(value.baseVersion) || value.baseVersion < 1) return null;
    if (stored.editor === "details" && transaction.kind !== "split_payment") {
      const nullableString = (item: unknown) => item === null || typeof item === "string";
      if (typeof value.title !== "string" || !Number.isFinite(value.amount) || typeof value.transactionDate !== "string" || typeof value.note !== "string") return null;
      if (![value.categoryId, value.paymentMethod, value.paymentSourceId].every(nullableString)) return null;
      // 加入商家之前存的草稿沒有這個欄位，當作沒有商家。
      if (value.merchant === undefined) value.merchant = "";
      if (typeof value.merchant !== "string") return null;
      if (value.amountText !== undefined && typeof value.amountText !== "string") return null;
      return stored as StoredTransactionDraft;
    }
    if (stored.editor === "shares" && transaction.kind === "split_payment" && isAmountInput(value.selfShare) && value.amounts && typeof value.amounts === "object" && !Array.isArray(value.amounts) && Object.values(value.amounts).every(isAmountInput)) {
      return stored as StoredTransactionDraft;
    }
  } catch {
    // 壞掉或舊版的草稿不應阻擋讀取交易。
  }
  return null;
}
