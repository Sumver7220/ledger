"use client";

import { useReadOnly } from "@/components/partner-view";
import { use, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@mantine/core";
import { ChevronLeft } from "lucide-react";
import type { Schemas } from "@/contracts";
import { api, failureText } from "@/lib/api";
import { paymentMethods } from "@/lib/payment-methods";
import { money, shortDate } from "@/lib/format";
import { counterpartyLabel } from "@/lib/debt-labels";
import { GuardedLink, useNavigationGuard } from "@/components/navigation-guard";
import { detailsChanges, hasUnsavedDetails, readTransactionDraft, sharesChanged, transactionDraftKey, type DetailsDraft, type StoredTransactionDraft } from "@/lib/transaction-draft";
import { categoryPath } from "@/lib/categories";
import { DeleteTransaction } from "@/components/transaction-detail/delete-transaction";
import { DetailsEditor } from "@/components/transaction-detail/details-editor";
import { RefundSection } from "@/components/transaction-detail/refund-section";
import { REQUEST_TIMEOUT } from "@/components/transaction-detail/request-timeout";
import { SharesEditor } from "@/components/transaction-detail/shares-editor";
import { channelLabel, formatRecordedAt } from "@/lib/entry-channel";
import { defaultReturnTarget, parseReturnTarget, returnTargetLabel } from "@/lib/detail-return";
import { CategoryTile } from "@/components/category-tile";

type Transaction = Schemas["Transaction"];
type Draft = DetailsDraft;

const SAVE_CONNECTION_ERROR = "連線失敗，無法確認是否已儲存。修改內容已保留，可以重試；若資料已更新，請重新載入確認。";
const SAVE_RESPONSE_ERROR = "無法確認儲存結果。修改內容已保留，請重新載入確認後再操作。";

function isTransactionResult(value: unknown): value is Transaction {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<Transaction>;
  return typeof result.transactionId === "string" && Number.isInteger(result.version) && Array.isArray(result.shares);
}

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = use(params);
  // 返回目標（F07）：只用驗證過的 from；沒有時回交易所在月份的所有紀錄。
  const from = parseReturnTarget(use(searchParams).from);
  const router = useRouter();
  // 查看對方帳本時唯讀：不顯示修改、退款、刪除，也不恢復草稿或依網址進入編輯。
  const readOnly = useReadOnly();
  const { userId, setBlocked } = useNavigationGuard();
  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [error, setError] = useState("");
  const [editingShares, setEditingShares] = useState(false);
  // 分攤與退款欄位保存原始輸入（數字或文字），送出前才驗證，不會把 0 或空白換成其他數字。
  const [selfShare, setSelfShare] = useState<number | string>(0);
  const [shareAmounts, setShareAmounts] = useState<Record<string, number | string>>({});
  const sharesVersion = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [settings, setSettings] = useState<Schemas["Settings"] | null>(null);
  const sharesFormId = useId();
  const [refundError, setRefundError] = useState("");
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const returnTarget = from ?? defaultReturnTarget(transaction?.transactionDate);
  const returnLabel = returnTargetLabel(returnTarget);
  // 所有紀錄自己還原頁次與捲動位置，不讓 Next 先捲到頂端蓋掉。
  const returnsToRecords = returnTarget === "/records" || returnTarget.startsWith("/records?");
  // 旅行產生的紀錄只能在旅行裡修改（兩邊帳本要一起更新）。
  const locked = readOnly || Boolean(transaction?.trip);
  const dirty = Boolean(transaction && (draft ? hasUnsavedDetails(transaction, draft) : editingShares && sharesChanged(transaction, selfShare, shareAmounts)));

  useEffect(() => {
    setBlocked(dirty);
    return () => setBlocked(false);
  }, [dirty, setBlocked]);

  useEffect(() => {
    if (!transaction) return;
    const key = transactionDraftKey(userId, transaction.transactionId);
    const stored: StoredTransactionDraft | null = !dirty ? null : draft
      ? { schemaVersion: 1, transactionKind: transaction.kind, editor: "details", value: draft }
      : { schemaVersion: 1, transactionKind: transaction.kind, editor: "shares", value: { baseVersion: sharesVersion.current ?? transaction.version, selfShare, amounts: shareAmounts } };
    try {
      if (stored) window.sessionStorage.setItem(key, JSON.stringify(stored));
      else window.sessionStorage.removeItem(key);
    } catch {
      const timer = window.setTimeout(() => setDraftStorageFailed(true), 0);
      return () => window.clearTimeout(timer);
    }
  }, [transaction, draft, dirty, selfShare, shareAmounts, userId]);

  function forgetDraft(id = transaction?.transactionId) {
    if (!id) return;
    try { window.sessionStorage.removeItem(transactionDraftKey(userId, id)); } catch { /* 不影響已儲存結果。 */ }
  }

  function discardChanges() {
    forgetDraft();
    setDraft(null);
    setEditingShares(false);
    if (transaction) applyTransaction(transaction);
    setError("");
    setErrorStatus(null);
    setNotice("");
  }

  function applyTransaction(next: Transaction) {
    sharesVersion.current = next.version;
    setTransaction(next);
    setSelfShare(next.amount);
    setShareAmounts(Object.fromEntries(next.shares.map((share) => [share.debtId, share.amount])));
  }

  function startEditing(current: Transaction) {
    setDraft({
      baseVersion: current.version,
      title: current.title,
      amount: current.amount,
      transactionDate: current.transactionDate,
      categoryId: current.category?.categoryId ?? null,
      paymentMethod: current.paymentMethod ?? null,
      paymentSourceId: current.paymentSource?.paymentSourceId ?? null,
      merchant: current.merchant ?? "",
      note: current.note ?? "",
    });
    setError("");
    setNotice("");
    if (current.kind === "paid_by_other") return;
    void api<Schemas["Settings"]>("/api/v1/settings").then((result) => { if (result.ok) setSettings(result.data); });
  }

  useEffect(() => {
    let active = true;
    void api(`/api/v1/transactions/${id}`).then((result) => {
      if (!active) return;
      if (!result.ok) { setError(result.message ?? "讀取交易明細失敗"); return; }
      const loaded = result.data;
      if (!isTransactionResult(loaded)) { setError("讀取交易明細失敗，請重新載入。"); return; }
      applyTransaction(loaded);
      setDraft(null);
      setEditingShares(false);
      setError("");
      setErrorStatus(null);
      setNotice("");
      let stored: StoredTransactionDraft | null = null;
      try { stored = readTransactionDraft(window.sessionStorage.getItem(transactionDraftKey(userId, loaded.transactionId)), loaded); } catch { /* 裝置可能禁止暫存。 */ }
      const requestedEdit = new URLSearchParams(window.location.search).get("edit") === "1";
      // 只拿掉 edit，返回目標 from 要留著。
      if (requestedEdit) {
        const query = new URLSearchParams(window.location.search);
        query.delete("edit");
        window.history.replaceState(null, "", `${window.location.pathname}${query.size ? `?${query}` : ""}`);
      }
      const restore = !readOnly && stored && (stored.editor === "details" ? hasUnsavedDetails(loaded, stored.value) : sharesChanged(loaded, stored.value.selfShare, stored.value.amounts));
      if (stored && restore) {
        if (stored.editor === "details") setDraft(stored.value);
        else { sharesVersion.current = stored.value.baseVersion; setSelfShare(stored.value.selfShare); setShareAmounts(stored.value.amounts); setEditingShares(true); }
        setNotice("已恢復這個分頁中尚未儲存的修改，確認後可繼續儲存或取消。");
        if (stored.value.baseVersion !== loaded.version) { setError("這筆資料已更新。草稿仍保留原版本，請先核對；重新載入會放棄這份草稿。"); setErrorStatus(409); }
      } else if (requestedEdit && !readOnly) {
        if (loaded.kind === "expense" || loaded.kind === "income") startEditing(loaded);
      }
    });
    return () => { active = false; };
  }, [id, userId, readOnly]);

  function showError(message: string, status: number) {
    setError(message);
    setErrorStatus(status);
  }

  // 數字已由分攤表單驗證（F01）。
  async function saveShares(validSelfShare: number, validShares: number[]) {
    if (!transaction || busy) return;
    setBusy(true);
    setError("");
    setErrorStatus(null);
    setRefundError("");
    setNotice("");
    const result = await api(`/api/v1/split-payments/${transaction.transactionId}`, {
      method: "PUT",
      timeoutMs: REQUEST_TIMEOUT,
      version: sharesVersion.current ?? transaction.version,
      body: {
        paymentTotal: transaction.paymentTotal,
        selfShare: validSelfShare,
        shares: transaction.shares.map((share, index) => ({ debtId: share.debtId, amount: validShares[index] })),
      },
    });
    setBusy(false);
    if (!result.ok) { showError(failureText(result, "儲存失敗，請稍後重試", SAVE_CONNECTION_ERROR), result.status); return; }
    if (!isTransactionResult(result.data)) { showError(SAVE_RESPONSE_ERROR, 0); return; }
    applyTransaction(result.data);
    forgetDraft(result.data.transactionId);
    setEditingShares(false);
    setNotice("已儲存");
  }

  async function reloadTransaction() {
    if (!transaction || busy) return;
    setBusy(true);
    const result = await api(`/api/v1/transactions/${transaction.transactionId}`, { timeoutMs: REQUEST_TIMEOUT });
    setBusy(false);
    if (!result.ok) { showError(failureText(result, "重新載入失敗", "重新載入失敗，修改內容已保留。請檢查連線後再試一次。"), result.status); return; }
    if (!isTransactionResult(result.data)) { showError("目前無法讀取儲存結果，修改內容已保留，請再試一次。", 0); return; }
    applyTransaction(result.data);
    forgetDraft(result.data.transactionId);
    setDraft(null);
    setEditingShares(false);
    setError("");
    setErrorStatus(null);
    setNotice("");
  }

  // 項目與金額已由明細表單驗證。
  async function saveDetails() {
    if (!transaction || !draft || busy) return;
    // 只送出有變更的欄位，避免未修改的已封存分類或來源被拒絕。
    const changes = detailsChanges(transaction, draft);
    if (Object.keys(changes).length === 0) {
      setDraft(null);
      return;
    }
    setBusy(true);
    setError("");
    setErrorStatus(null);
    setNotice("");
    const result = await api(`/api/v1/transactions/${transaction.transactionId}`, { method: "PATCH", timeoutMs: REQUEST_TIMEOUT, version: draft.baseVersion, body: changes });
    setBusy(false);
    if (!result.ok) { showError(failureText(result, "儲存失敗", SAVE_CONNECTION_ERROR), result.status); return; }
    if (!isTransactionResult(result.data)) { showError(SAVE_RESPONSE_ERROR, 0); return; }
    applyTransaction(result.data);
    forgetDraft(result.data.transactionId);
    setDraft(null);
    setNotice("已儲存");
  }

  function leaveDeleted() {
    forgetDraft();
    window.dispatchEvent(new CustomEvent("ledger:notice", { detail: { message: `已刪除「${transaction!.title}」${transaction!.kind === "income" ? "+" : "−"}${money(transaction!.amount)}` } }));
    window.dispatchEvent(new Event("ledger:updated"));
    // 取代已刪明細這筆歷史紀錄，上一頁不會回到「找不到」。
    router.replace(returnTarget, { scroll: !returnsToRecords });
  }

  const transactionError = error && transaction?.kind !== "split_payment" && <div role="alert" className="form-error">
    <p>{error}</p>
    {(errorStatus === 409 || errorStatus === 0) && <Button type="button" variant="default" disabled={busy} onClick={() => void reloadTransaction()}>重新載入</Button>}
  </div>;

  return <main id="main-content" tabIndex={-1} className="page-wrap transaction-page">
    <div className="page-heading"><div>
      <GuardedLink className="debt-back-link transaction-back-link" href={returnTarget} replace scroll={!returnsToRecords} aria-label={`返回${returnLabel}`}><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />{returnLabel}</GuardedLink>
      <h1>{transaction && <CategoryTile names={[transaction.category?.name, transaction.category?.parentName, transaction.title]} kind={transaction.kind === "income" ? "income" : "expense"} />}{transaction?.title ?? "交易明細"}</h1>
    </div></div>
    {dirty && draftStorageFailed && <p className="form-error" role="alert">目前無法在此裝置暫存草稿，請先儲存修改再離開。</p>}
    {!transaction ? error ? <p className="form-error" role="alert">{error}</p> : <p role="status">載入交易明細中…</p> : <section className="panel transaction-detail page-fill" aria-label="交易明細">
      {transaction.trip && <div className="trip-managed-note">
        <p>旅行：{transaction.trip.name}<small>這筆由旅行記下，兩邊帳本會一起更新</small></p>
        {!readOnly && <Button component={GuardedLink} href={`/trips/${transaction.trip.tripId}?edit=${transaction.trip.expenseId}`} variant="light" color="ledger">到旅行中修改</Button>}
      </div>}
      <dl className="transaction-meta"><dt>日期</dt><dd>{shortDate(transaction.transactionDate)}</dd>{transaction.merchant && <><dt>商家</dt><dd>{transaction.merchant}</dd></>}<dt>分類</dt><dd>{transaction.category ? categoryPath(transaction.category) : "未分類"}</dd>{transaction.kind !== "income" && <><dt>付款方式</dt><dd>{paymentMethods.find((item) => item.value === transaction.paymentMethod)?.label ?? "未指定"}</dd><dt>付款來源</dt><dd>{transaction.paymentSource?.name ?? "未指定"}</dd></>}{transaction.note && <><dt>備註</dt><dd>{transaction.note}</dd></>}<dt>來源</dt><dd>{channelLabel(transaction.channel)}</dd><dt>記下時間</dt><dd><time dateTime={transaction.createdAt}>{formatRecordedAt(transaction.createdAt)}</time></dd></dl>
      {transaction.kind !== "split_payment" && <section className={`transaction-amount${draft ? " editing" : ""}`} aria-label="收支明細">
        <p className={transaction.kind === "income" ? "income" : "expense"}>{transaction.kind === "income" ? "+" : "−"}{money(transaction.amount)}</p>
        {draft ? <DetailsEditor transaction={transaction} draft={draft} settings={settings} busy={busy} errorNode={transactionError}
          onChange={(update) => setDraft((current) => current && update(current))} onSave={() => void saveDetails()} onCancel={discardChanges} /> : !locked && <Button type="button" variant="default" onClick={() => startEditing(transaction)}>修改</Button>}
        {notice && <p className="form-success" role="status">{notice}</p>}
      </section>}
      {transaction.kind === "split_payment" && <section className="transaction-amount" aria-label="分攤明細">
        <p className="transaction-split-total">付款合計 {money(transaction.paymentTotal ?? 0)}・自己分攤 {money(transaction.amount)}</p>
        <ul>{transaction.shares.map((share) => <li key={share.debtId}>
          {/* 往來款不開放給互相查看的對象，只顯示文字。 */}
          {readOnly ? <span><strong>{counterpartyLabel(share.counterparty)}</strong> <span>分攤 {money(share.amount)}・已還 {money(share.settledAmount)}・尚餘 {money(share.remainingAmount)}</span></span> : <GuardedLink href={`/balances/${share.debtId}`}>
            <strong>{counterpartyLabel(share.counterparty)}</strong> <span>分攤 {money(share.amount)}・已還 {money(share.settledAmount)}・尚餘 {money(share.remainingAmount)}</span>
          </GuardedLink>}
        </li>)}</ul>
        {editingShares ? <SharesEditor transaction={transaction} formId={sharesFormId} selfShare={selfShare} shareAmounts={shareAmounts} busy={busy}
          onChange={(nextSelf, nextAmounts) => { setSelfShare(nextSelf); setShareAmounts(nextAmounts); }}
          onSave={(validSelf, validShares) => void saveShares(validSelf, validShares)} onCancel={discardChanges} /> : !locked && <Button type="button" variant="default" onClick={() => { setError(""); setEditingShares(true); }}>修改分攤</Button>}
        {error && <div role="alert" className="form-error"><p>{error}</p>
          {/* 重試是送出同一張分攤表單，改過的值會先重新驗證。 */}
          {errorStatus !== 409 && editingShares && <Button type="submit" form={sharesFormId} variant="default" disabled={busy}>重試</Button>}
          {(errorStatus === 409 || errorStatus === 0) && <Button type="button" variant="default" disabled={busy} onClick={() => void reloadTransaction()}>重新載入</Button>}
        </div>}
        {notice && <p className="form-success" role="status">{notice}</p>}
      </section>}
      {(transaction.kind === "expense" || transaction.kind === "split_payment") && <RefundSection transaction={transaction} locked={locked} busy={busy} setBusy={setBusy} error={refundError} setError={setRefundError}
        onSaved={(next) => { applyTransaction(next); setErrorStatus(null); }} onRemoved={applyTransaction} />}
      {!locked && <DeleteTransaction transaction={transaction} busy={busy} setBusy={setBusy} onDeleted={leaveDeleted} />}
      {!draft && transactionError}
    </section>}
  </main>;
}
