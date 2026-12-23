import { describe, expect, it } from "vitest";
import type { Schemas } from "../../src/contracts";
import { detailsChanges, draftAmountCheck, hasUnsavedDetails, readTransactionDraft, sharesChanged, transactionDraftKey, withAmountInput, type DetailsDraft } from "../../src/features/transactions/ui/detail/transaction-draft";

const transaction = {
  kind: "expense", version: 4, amount: 120, title: "午餐", transactionDate: "2026-11-08",
  category: { categoryId: "category" }, paymentSource: { paymentSourceId: "source" }, paymentMethod: "cash", note: null, merchant: null,
  shares: [{ debtId: "debt", amount: 180 }],
} as Schemas["Transaction"];
const draft: DetailsDraft = { baseVersion: 4, title: "午餐", amount: 120, transactionDate: "2026-11-08", categoryId: "category", paymentSourceId: "source", paymentMethod: "cash", merchant: "", note: "" };

describe("transaction editing drafts", () => {
  it("does not mark whitespace-only differences as unsaved changes", () => {
    expect(detailsChanges(transaction, { ...draft, title: " 午餐 ", note: "  " })).toEqual({});
  });
  it("sends only changed fields and keeps the original save version", () => {
    const changed = { ...draft, amount: 150, paymentMethod: "line_pay" };
    expect(detailsChanges(transaction, changed)).toEqual({ amount: 150, paymentMethod: "line_pay" });
    expect(changed.baseVersion).toBe(4);
  });
  it("restores the original version even when the server has a newer version", () => {
    const saved = { schemaVersion: 1, transactionKind: "expense", editor: "details", value: { ...draft, amount: 150 } };
    const restored = readTransactionDraft(JSON.stringify(saved), { ...transaction, version: 5 });
    expect(restored?.value.baseVersion).toBe(4);
  });
  it("sends the merchant when it changes and null when it is cleared", () => {
    expect(detailsChanges(transaction, { ...draft, merchant: " 全家 " })).toEqual({ merchant: "全家" });
    expect(detailsChanges({ ...transaction, merchant: "全家" }, { ...draft, merchant: "  " })).toEqual({ merchant: null });
    expect(detailsChanges({ ...transaction, kind: "paid_by_other" }, { ...draft, merchant: "全家" })).toEqual({});
  });
  it("restores drafts saved before the merchant field existed", () => {
    const { merchant: _omitted, ...older } = draft;
    void _omitted;
    const restored = readTransactionDraft(JSON.stringify({ schemaVersion: 1, transactionKind: "expense", editor: "details", value: older }), transaction);
    expect(restored?.editor === "details" && restored.value.merchant).toBe("");
  });
  it("rejects damaged, obsolete, and different-kind drafts", () => {
    expect(readTransactionDraft("{", transaction)).toBeNull();
    expect(readTransactionDraft(JSON.stringify({ schemaVersion: 0 }), transaction)).toBeNull();
    expect(readTransactionDraft(JSON.stringify({ schemaVersion: 1, transactionKind: "income", editor: "details", value: draft }), transaction)).toBeNull();
    expect(readTransactionDraft(JSON.stringify({ schemaVersion: 1, transactionKind: "expense", editor: "details", value: { ...draft, baseVersion: null } }), transaction)).toBeNull();
  });
  it("separates drafts belonging to different users and transactions", () => {
    expect(transactionDraftKey("user-a", "record")).not.toBe(transactionDraftKey("user-b", "record"));
    expect(transactionDraftKey("user-a", "record")).not.toBe(transactionDraftKey("user-a", "other"));
  });
  it("detects split changes while allowing unchanged amounts to remain omitted", () => {
    expect(sharesChanged(transaction, 120, {})).toBe(false);
    expect(sharesChanged(transaction, 100, { debt: 200 })).toBe(true);
    expect(sharesChanged(transaction, 120, { debt: 170 })).toBe(true);
  });
  it("restores split drafts and rejects invalid share amounts", () => {
    const split = { ...transaction, kind: "split_payment" as const };
    const saved = { schemaVersion: 1, transactionKind: "split_payment", editor: "shares", value: { baseVersion: 4, selfShare: 100, amounts: { debt: 200 } } };
    expect(readTransactionDraft(JSON.stringify(saved), split)?.value.baseVersion).toBe(4);
    expect(readTransactionDraft(JSON.stringify({ ...saved, value: { ...saved.value, amounts: { debt: { amount: 200 } } } }), split)).toBeNull();
    // 分攤草稿保留原始輸入文字（例如尚未修正的 "0"），重新整理後仍顯示原文。
    const typed = readTransactionDraft(JSON.stringify({ ...saved, value: { ...saved.value, selfShare: "", amounts: { debt: "0" } } }), split);
    expect(typed?.editor === "shares" && typed.value.amounts).toEqual({ debt: "0" });
    expect(sharesChanged(split, "", { debt: "0" })).toBe(true);
  });

  // F01：非法金額不可被換成其他數字送出，也不可因「沒有變更」而默默結束編輯。
  it("keeps an invalid amount as typed and blocks it from the PATCH payload", () => {
    for (const raw of ["0", "", "-5", "1.5"]) {
      const edited = withAmountInput(draft, raw);
      expect(edited.amountText).toBe(raw);
      expect(edited.amount).toBe(120);
      expect(draftAmountCheck(edited).ok).toBe(false);
      expect(hasUnsavedDetails(transaction, edited)).toBe(true);
    }
  });
  it("uses the typed legal amount exactly", () => {
    const edited = withAmountInput(draft, "1");
    expect(draftAmountCheck(edited)).toEqual({ ok: true, value: 1 });
    expect(detailsChanges(transaction, edited)).toEqual({ amount: 1 });
    expect(hasUnsavedDetails(transaction, withAmountInput(draft, "120"))).toBe(false);
  });
  it("restores the typed amount text and rejects a malformed one", () => {
    const saved = { schemaVersion: 1, transactionKind: "expense", editor: "details", value: withAmountInput(draft, "0") };
    const restored = readTransactionDraft(JSON.stringify(saved), transaction);
    expect(restored?.editor === "details" && restored.value.amountText).toBe("0");
    expect(readTransactionDraft(JSON.stringify({ ...saved, value: { ...saved.value, amountText: 0 } }), transaction)).toBeNull();
  });
});
