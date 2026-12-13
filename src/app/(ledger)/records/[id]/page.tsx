"use client";

import { useReadOnly } from "@/components/partner-view";
import { use, useEffect, useId, useRef, useState } from "react";
import { checkAmount } from "@/lib/amount-input";
import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { amountRule } from "@/components/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/components/form-number-field";
import { useRouter } from "next/navigation";
import { Button, Modal, Select, Textarea, TextInput } from "@mantine/core";
import { ChevronLeft, Trash2 } from "lucide-react";
import { AmountInput } from "@/components/amount-input";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { paymentMethods } from "@/lib/payment-methods";
import { money, shortDate, taipeiToday } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { counterpartyLabel } from "@/lib/debt-labels";
import { GuardedLink, useNavigationGuard } from "@/components/navigation-guard";
import { detailsChanges, hasUnsavedDetails, readTransactionDraft, withAmountInput, sharesChanged, transactionDraftKey, type DetailsDraft, type StoredTransactionDraft } from "@/lib/transaction-draft";
import { categoryPath } from "@/lib/categories";
import { channelLabel, formatRecordedAt } from "@/lib/entry-channel";
import { CategoryTiles } from "@/components/category-tiles";
import { defaultReturnTarget, parseReturnTarget, returnTargetLabel } from "@/lib/detail-return";
import { CategoryTile } from "@/components/category-tile";

type DeleteImpact = Schemas["ChangeImpact"];

type Transaction = Schemas["Transaction"];
type Refund = Transaction["refunds"][number];
type Draft = DetailsDraft;

const SAVE_CONNECTION_ERROR = "連線失敗，無法確認是否已儲存。修改內容已保留，可以重試；若資料已更新，請重新載入確認。";
const SAVE_RESPONSE_ERROR = "無法確認儲存結果。修改內容已保留，請重新載入確認後再操作。";
const DELETE_CONNECTION_ERROR = "連線失敗，這筆還沒刪除。請檢查連線後再試一次。";

function isTransactionResult(value: unknown): value is Transaction {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<Transaction>;
  return typeof result.transactionId === "string" && Number.isInteger(result.version) && Array.isArray(result.shares);
}


// 兩層分類的候選：同一種收支的分類。設定還沒載入或找不到目前的分類時，仍要看得出原本選了什麼。
function pickerCategories(transaction: Transaction, settings: Schemas["Settings"] | null): Schemas["Category"][] {
  const all = (settings?.categories ?? []).filter((item) => item.kind === transaction.kind);
  const current = transaction.category;
  if (!current || all.some((item) => item.categoryId === current.categoryId)) return all;
  return [{ categoryId: current.categoryId, name: categoryPath(current), kind: current.kind, parentCategoryId: null, archived: current.archived, version: 1 }, ...all];
}

function sourceOptions(transaction: Transaction, settings: Schemas["Settings"] | null, draft: Draft) {
  const options = (settings?.paymentSources ?? []).filter((item) => !item.archived || item.paymentSourceId === draft.paymentSourceId).map((item) => ({ value: item.paymentSourceId, label: item.name }));
  const current = transaction.paymentSource;
  return current && !options.some((item) => item.value === current.paymentSourceId) ? [{ value: current.paymentSourceId, label: current.name }, ...options] : options;
}

type DetailsValues = { title: string; merchant: string; amount: number | string; transactionDate: string; categoryId: string | null; paymentMethod: string | null; paymentSourceId: string | null; note: string };

/**
 * 修改明細（@mantine/form，controlled）：每次輸入都回報給頁面，頁面據此判斷有沒有未存修改並寫入這個分頁的草稿。
 * 金額保留原文（F01）：只有改過金額才記下 amountText，合法時才更新 amount，草稿格式和原本一樣。
 */
function DetailsEditor({ transaction, draft, settings, busy, errorNode, onChange, onSave, onCancel }: {
  transaction: Transaction;
  draft: Draft;
  settings: Schemas["Settings"] | null;
  busy: boolean;
  errorNode: React.ReactNode;
  onChange: (update: (current: Draft) => Draft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const form = useLedgerForm<DetailsValues>({
    mode: "controlled",
    initialValues: { title: draft.title, merchant: draft.merchant, amount: draft.amountText ?? draft.amount, transactionDate: draft.transactionDate, categoryId: draft.categoryId, paymentMethod: draft.paymentMethod, paymentSourceId: draft.paymentSourceId, note: draft.note },
    validate: {
      title: (value) => transaction.kind === "paid_by_other" ? null : isNotEmpty("請輸入項目。")(value.trim()),
      amount: ruleValidator(amountRule(1)),
    },
    onValuesChange: (values, previous) => onChange((current) => {
      const next = { ...current, title: values.title, merchant: values.merchant, transactionDate: values.transactionDate, categoryId: values.categoryId, paymentMethod: values.paymentMethod, paymentSourceId: values.paymentSourceId, note: values.note };
      return values.amount !== previous.amount ? withAmountInput(next, values.amount) : next;
    }),
  });
  const kind = transaction.kind;
  // 點儲存、按 Enter、先切換欄位再儲存都在這裡用原始輸入驗證；非法時不送 PATCH，也不關閉編輯。
  return <form className="form-stack" noValidate onSubmit={form.onSubmit(() => onSave(), (errors) => { const first = ["title", "amount"].find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); })}>
    {kind !== "paid_by_other" && <TextInput label="項目" aria-label="項目" withAsterisk maxLength={120} {...form.getInputProps("title")} />}
    {(kind === "income" || kind === "expense") && <TextInput label="商家" aria-label="商家" maxLength={120} {...form.getInputProps("merchant")} />}
    <AmountInput label="金額" aria-label="金額" {...numberFieldProps(form, "amount")} />
    {kind !== "paid_by_other" && <DatePickerInput label="日期" aria-label="日期" valueFormat="YYYY年M月D日" {...form.getInputProps("transactionDate")} />}
    {kind !== "paid_by_other" && <CategoryTiles categories={pickerCategories(transaction, settings)} value={form.values.categoryId} onChange={(value) => form.setFieldValue("categoryId", value)} kind={kind === "income" ? "income" : "expense"} />}
    {kind === "expense" && <Select label="付款方式" aria-label="付款方式" allowDeselect={false} data={paymentMethods} {...form.getInputProps("paymentMethod")} />}
    {kind === "expense" && <Select label="付款來源" aria-label="付款來源" allowDeselect={false} data={sourceOptions(transaction, settings, draft)} {...form.getInputProps("paymentSourceId")} />}
    <Textarea label="備註" aria-label="備註" autosize minRows={2} maxRows={6} maxLength={500} {...form.getInputProps("note")} />
    {errorNode}
    <div className="transaction-edit-actions"><Button type="submit" loading={busy}>儲存</Button><Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button></div>
  </form>;
}

type SharesValues = { selfShare: number | string; shares: Record<string, number | string> };

/** 修改分攤（@mantine/form，controlled）：每次輸入都回報給頁面存成草稿；送出時只把已通過驗證的數字交給頁面。 */
function SharesEditor({ transaction, formId, selfShare, shareAmounts, busy, onChange, onSave, onCancel }: {
  transaction: Transaction;
  formId: string;
  selfShare: number | string;
  shareAmounts: Record<string, number | string>;
  busy: boolean;
  onChange: (selfShare: number | string, amounts: Record<string, number | string>) => void;
  onSave: (selfShare: number, shares: number[]) => void;
  onCancel: () => void;
}) {
  const form = useLedgerForm<SharesValues>({
    mode: "controlled",
    initialValues: { selfShare, shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, shareAmounts[share.debtId] ?? share.amount])) },
    validate: {
      selfShare: ruleValidator(amountRule(0)),
      shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, ruleValidator(amountRule(1))])),
    },
    onValuesChange: (values) => onChange(values.selfShare, values.shares),
  });
  const fieldsInOrder = ["selfShare", ...transaction.shares.map((share) => `shares.${share.debtId}`)];
  return <form id={formId} className="form-stack" noValidate onSubmit={form.onSubmit(
    (values) => onSave(ruleValue(amountRule(0), values.selfShare), transaction.shares.map((share) => ruleValue(amountRule(1), values.shares[share.debtId]))),
    (errors) => { const first = fieldsInOrder.find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); },
  )}>
    <AmountInput label="自己分攤" aria-label="自己分攤" {...numberFieldProps(form, "selfShare")} />
    {transaction.shares.map((share) => <AmountInput key={share.debtId} label={counterpartyLabel(share.counterparty)} aria-label={`${counterpartyLabel(share.counterparty)} 分攤`} {...numberFieldProps(form, `shares.${share.debtId}`)} />)}
    <div className="transaction-edit-actions"><Button type="submit" loading={busy}>儲存</Button><Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button></div>
  </form>;
}

type RefundValues = { refundDate: string; amount: number | string; selfAmount: number | string; shares: Record<string, number | string> };
type RefundInput = { refundDate: string; amount: number; selfAmount: number; allocations: number[] };

/** 記退款／修改退款（@mantine/form）：每次打開都重新掛載。新增從空白開始，避免預填 0 後被當成金額。 */
function RefundEditor({ transaction, refund, busy, onSave, onCancel }: {
  transaction: Transaction;
  refund: Refund | null;
  busy: boolean;
  onSave: (input: RefundInput) => void;
  onCancel: () => void;
}) {
  const isSplit = transaction.kind === "split_payment";
  const form = useLedgerForm<RefundValues>({
    mode: "controlled",
    initialValues: {
      refundDate: refund?.refundDate ?? taipeiToday(),
      amount: refund?.amount ?? "",
      selfAmount: refund?.selfAmount ?? 0,
      shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, refund?.allocations.find((item) => item.debtId === share.debtId)?.amount ?? 0])),
    },
    validate: {
      amount: ruleValidator(amountRule(1)),
      selfAmount: (value) => isSplit ? ruleValidator(amountRule(0))(value) : null,
      shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, (value: unknown) => isSplit ? ruleValidator(amountRule(0))(value) : null])),
    },
  });
  const fieldsInOrder = ["amount", ...(isSplit ? ["selfAmount", ...transaction.shares.map((share) => `shares.${share.debtId}`)] : [])];
  return <form className="form-stack" aria-label={refund ? "修改退款" : "記退款"} noValidate onSubmit={form.onSubmit(
    (values) => {
      const amount = ruleValue(amountRule(1), values.amount);
      onSave({
        refundDate: values.refundDate, amount,
        selfAmount: isSplit ? ruleValue(amountRule(0), values.selfAmount) : amount,
        allocations: isSplit ? transaction.shares.map((share) => ruleValue(amountRule(0), values.shares[share.debtId])) : [],
      });
    },
    (errors) => { const first = fieldsInOrder.find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); },
  )}>
    <DatePickerInput label="退款日期" aria-label="退款日期" valueFormat="YYYY年M月D日" {...form.getInputProps("refundDate")} />
    <AmountInput label="退款金額" aria-label="退款金額" {...numberFieldProps(form, "amount")} />
    {isSplit && <>
      <AmountInput label="自己分得" aria-label="自己分得" {...numberFieldProps(form, "selfAmount")} />
      {transaction.shares.map((share) => <AmountInput key={share.debtId} label={`${counterpartyLabel(share.counterparty)} 分得`} aria-label={`${counterpartyLabel(share.counterparty)} 分得`} {...numberFieldProps(form, `shares.${share.debtId}`)} />)}
      {!refund && transaction.shares.map((share) => {
        const allocated = checkAmount(form.values.shares[share.debtId] ?? 0, { min: 0 });
        const overpaid = allocated.ok ? Math.max(0, allocated.value - share.remainingAmount) : 0;
        return overpaid > 0 ? <p key={`preview-${share.debtId}`}>將新增退款應退還 {money(overpaid)} 給{counterpartyLabel(share.counterparty)}</p> : null;
      })}
    </>}
    <div className="transaction-edit-actions">
      <Button type="submit" loading={busy}>{refund ? "儲存修改" : isSplit ? "儲存" : "記退款"}</Button>
      <Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button>
    </div>
  </form>;
}

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = use(params);
  // 返回目標（F07）：只用驗證過的 from；沒有時回交易所在月份的所有紀錄。
  const from = parseReturnTarget(use(searchParams).from);
  const router = useRouter();
  // 查看對方帳本時唯讀：不顯示修改、退款、刪除，也不恢復草稿或依網址進入編輯。
  const readOnly = useReadOnly();
  // 旅行產生的紀錄只能在旅行裡修改（兩邊帳本要一起更新）。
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
  const [deleteError, setDeleteError] = useState("");
  const [deleteImpact, setDeleteImpact] = useState<DeleteImpact | null>(null);
  const [editingRefund, setEditingRefund] = useState(false);
  // null 表示新增；有值時是在修改那一筆退款。
  const [refundTarget, setRefundTarget] = useState<Refund | null>(null);
  const [deletingRefundId, setDeletingRefundId] = useState<string | null>(null);
  const [refundNotice, setRefundNotice] = useState("");
  // 每次打開退款表單都換一個編號，讓表單重新掛載、從這次的初始值開始。
  const [refundFormId, setRefundFormId] = useState(0);
  const sharesFormId = useId();
  const [refundError, setRefundError] = useState("");
  const refundKey = useIdempotencyKey();
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const returnTarget = from ?? defaultReturnTarget(transaction?.transactionDate);
  const returnLabel = returnTargetLabel(returnTarget);
  // 所有紀錄自己還原頁次與捲動位置，不讓 Next 先捲到頂端蓋掉。
  const returnsToRecords = returnTarget === "/records" || returnTarget.startsWith("/records?");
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
    void fetch("/api/v1/settings", { cache: "no-store" })
      .then(async (response) => { if (response.ok) setSettings(await response.json() as Schemas["Settings"]); });
  }

  useEffect(() => {
    let active = true;
    void fetch(`/api/v1/transactions/${id}`, { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json().catch(() => null);
        if (!response.ok) throw new Error(result?.error?.message ?? "讀取交易明細失敗");
        if (!isTransactionResult(result)) throw new Error("讀取交易明細失敗，請重新載入。");
        if (active) {
          const loaded = result as Transaction;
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
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "讀取交易明細失敗");
      });
    return () => { active = false; };
  }, [id, userId, readOnly]);

  // 數字已由分攤表單驗證（F01）。
  async function saveShares(validSelfShare: number, validShares: number[]) {
    if (!transaction || busy) return;
    setBusy(true);
    setError("");
    setErrorStatus(null);
    setRefundError("");
    setNotice("");
    try {
      const response = await fetch(`/api/v1/split-payments/${transaction.transactionId}`, {
        method: "PUT",
        signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json", "if-match": String(sharesVersion.current ?? transaction.version) },
        body: JSON.stringify({
          paymentTotal: transaction.paymentTotal,
          selfShare: validSelfShare,
          shares: transaction.shares.map((share, index) => ({ debtId: share.debtId, amount: validShares[index] })),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(result?.error?.message ?? "儲存失敗，請稍後重試");
        setErrorStatus(response.status);
        return;
      }
      if (!isTransactionResult(result)) {
        setError(SAVE_RESPONSE_ERROR);
        setErrorStatus(0);
        return;
      }
      applyTransaction(result);
      forgetDraft(result.transactionId);
      setEditingShares(false);
      setNotice("已儲存");
    } catch {
      setError(SAVE_CONNECTION_ERROR);
      setErrorStatus(0);
    } finally {
      setBusy(false);
    }
  }

  async function reloadTransaction() {
    if (!transaction || busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/transactions/${transaction.transactionId}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(result?.error?.message ?? "重新載入失敗");
        setErrorStatus(response.status);
        return;
      }
      if (!isTransactionResult(result)) {
        setError("目前無法讀取儲存結果，修改內容已保留，請再試一次。");
        setErrorStatus(0);
        return;
      }
      applyTransaction(result);
      forgetDraft(result.transactionId);
      setDraft(null);
      setEditingShares(false);
      setError("");
      setErrorStatus(null);
      setNotice("");
    } catch {
      setError("重新載入失敗，修改內容已保留。請檢查連線後再試一次。");
      setErrorStatus(0);
    } finally {
      setBusy(false);
    }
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
    try {
      const response = await fetch(`/api/v1/transactions/${transaction.transactionId}`, {
        method: "PATCH",
        signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json", "if-match": String(draft.baseVersion) },
        body: JSON.stringify(changes),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(result?.error?.message ?? "儲存失敗");
        setErrorStatus(response.status);
        return;
      }
      if (!isTransactionResult(result)) {
        setError(SAVE_RESPONSE_ERROR);
        setErrorStatus(0);
        return;
      }
      applyTransaction(result);
      forgetDraft(result.transactionId);
      setDraft(null);
      setNotice("已儲存");
    } catch {
      setError(SAVE_CONNECTION_ERROR);
      setErrorStatus(0);
    } finally {
      setBusy(false);
    }
  }

  async function openDeleteConfirmation() {
    if (!transaction || busy) return;
    setDeleteError("");
    setBusy(true);
    try {
      const response = await fetch("/api/v1/change-impact", {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetType: "transaction", targetId: transaction.transactionId, action: "delete" }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setDeleteError(result?.error?.message ?? "無法載入刪除影響，請稍後再試。");
        return;
      }
      setDeleteImpact(result as DeleteImpact);
    } catch {
      // 斷線時不能毫無反應：留在明細頁並說明還沒刪除。
      setDeleteError(DELETE_CONNECTION_ERROR);
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!transaction || deleteImpact?.blocked || busy) return;
    setDeleteError("");
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/transactions/${transaction.transactionId}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(15_000),
        headers: { "if-match": String(transaction.version) },
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        setDeleteError(result?.error?.message ?? "刪除失敗，請稍後再試。");
        return;
      }
    } catch {
      setDeleteError(DELETE_CONNECTION_ERROR);
      return;
    } finally {
      setBusy(false);
    }
    forgetDraft();
    setDeleteImpact(null);
    window.dispatchEvent(new CustomEvent("ledger:notice", { detail: { message: `已刪除「${transaction.title}」${transaction.kind === "income" ? "+" : "−"}${money(transaction.amount)}` } }));
    window.dispatchEvent(new Event("ledger:updated"));
    // 取代已刪明細這筆歷史紀錄，上一頁不會回到「找不到」。
    router.replace(returnTarget, { scroll: !returnsToRecords });
  }

  function openRefundForm(refund: Refund | null) {
    setRefundTarget(refund);
    setRefundFormId((id) => id + 1);
    setDeletingRefundId(null);
    setRefundError("");
    setRefundNotice("");
    setEditingRefund(true);
  }

  // 數字已由退款表單驗證（F01）。
  async function saveRefund({ refundDate, amount: validRefundAmount, selfAmount: validSelfAmount, allocations: validAllocations }: RefundInput) {
    if (!transaction || busy) return;
    setBusy(true);
    setRefundError("");
    setRefundNotice("");
    const editing = refundTarget;
    const endpoint = editing
      ? `/api/v1/transactions/${transaction.transactionId}/refunds/${editing.refundId}`
      : `/api/v1/transactions/${transaction.transactionId}/refunds`;
    const payload = JSON.stringify({
      refundDate,
      amount: validRefundAmount,
      selfAmount: validSelfAmount,
      allocations: transaction.kind === "split_payment"
        ? transaction.shares.flatMap((share, index) => validAllocations[index]! > 0 ? [{ debtId: share.debtId, amount: validAllocations[index]! }] : [])
        : [],
    });
    const response = await fetch(endpoint, {
      method: editing ? "PATCH" : "POST",
      headers: { "content-type": "application/json", ...(editing ? { "if-match": String(transaction.version) } : { "idempotency-key": refundKey.keyFor(endpoint + payload) }) },
      body: payload,
    }).catch(() => null);
    if (!response) {
      setBusy(false);
      setRefundError(CONNECTION_LOST_MESSAGE);
      return;
    }
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      setBusy(false);
      setRefundError(result?.error?.message ?? "儲存退款失敗");
      return;
    }
    if (!editing) refundKey.clear();
    // 退款會改變交易版本，用回應裡的最新交易，之後的修改才不會版本衝突。
    applyTransaction(result.transaction as Transaction);
    setBusy(false);
    setEditingRefund(false);
    setRefundTarget(null);
    setErrorStatus(null);
    setRefundNotice(editing ? "退款已更新" : "已記錄退款");
  }

  async function deleteRefund(refundId: string) {
    if (!transaction) return;
    setBusy(true);
    setRefundError("");
    setRefundNotice("");
    const response = await fetch(`/api/v1/transactions/${transaction.transactionId}/refunds/${refundId}`, {
      method: "DELETE",
      headers: { "if-match": String(transaction.version) },
    }).catch(() => null);
    const result = response && await response.json().catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      setRefundError(response ? result?.error?.message ?? "刪除退款失敗" : CONNECTION_LOST_MESSAGE);
      return;
    }
    applyTransaction(result as Transaction);
    setDeletingRefundId(null);
    setRefundNotice("退款已刪除");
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
      {(transaction.kind === "expense" || transaction.kind === "split_payment") && <section className="transaction-refunds" id="refunds" aria-label="退款紀錄">
        <h2>退款紀錄</h2>
        <p>已退款 {money(transaction.refundedTotal)}・可退 {money(transaction.refundableAmount)}</p>
        {transaction.refunds.length > 0 && <ul className="refund-list">{transaction.refunds.map((refund) => <li key={refund.refundId}>
          <div className="refund-line">
            <span>{shortDate(refund.refundDate)}・{money(refund.amount)}{transaction.kind === "split_payment" && <small>自己 {money(refund.selfAmount)}{refund.allocations.map((allocation) => `、${allocation.counterparty} ${money(allocation.amount)}`).join("")}</small>}</span>
            {!locked && deletingRefundId !== refund.refundId && !(editingRefund && refundTarget?.refundId === refund.refundId) && <div className="refund-actions">
              <Button type="button" variant="subtle" color="ledger" size="xs" aria-label={`修改 ${shortDate(refund.refundDate)} 的退款`} onClick={() => openRefundForm(refund)}>修改</Button>
              <Button type="button" variant="subtle" color="brick" size="xs" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} aria-label={`刪除 ${shortDate(refund.refundDate)} 的退款`} onClick={() => { setEditingRefund(false); setRefundError(""); setRefundNotice(""); setDeletingRefundId(refund.refundId); }}>刪除</Button>
            </div>}
          </div>
          {deletingRefundId === refund.refundId && <div className="refund-confirm" role="group" aria-label="確認刪除退款">
            <p>刪除後，{Number(refund.refundDate.slice(5, 7))} 月的支出會加回 {money(refund.amount)}。</p>
            <div className="transaction-edit-actions"><Button type="button" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={busy} onClick={() => void deleteRefund(refund.refundId)}>確認刪除</Button><Button type="button" variant="default" disabled={busy} onClick={() => setDeletingRefundId(null)}>取消</Button></div>
          </div>}
        </li>)}</ul>}
        {editingRefund ? <RefundEditor key={refundFormId} transaction={transaction} refund={refundTarget} busy={busy} onSave={(input) => void saveRefund(input)}
          onCancel={() => { setEditingRefund(false); setRefundTarget(null); setRefundError(""); }} /> : !locked && transaction.refundableAmount > 0 && !deletingRefundId && <Button type="button" variant="default" className="refund-open-button" onClick={() => openRefundForm(null)}>退款{transaction.title}</Button>}
        {refundError && <p role="alert" className="form-error">{refundError}</p>}
        {refundNotice && <p className="form-success" role="status">{refundNotice}</p>}
      </section>}
      {!locked && <Button className="transaction-delete" type="button" variant="subtle" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={busy && !deleteImpact} onClick={() => void openDeleteConfirmation()}>刪除</Button>}
      {!deleteImpact && deleteError && <p className="form-error" role="alert">{deleteError}</p>}
      {!draft && transactionError}
      <Modal opened={!!deleteImpact} onClose={() => { setDeleteImpact(null); setDeleteError(""); }} title={`刪除「${transaction.title}」？`} aria-label="確認刪除">
        {[...(deleteImpact?.effects ?? []), ...(deleteImpact?.blockingReasons ?? [])].map((effect, index) => <p key={`${index}-${effect.message}`}>{effect.message}</p>)}
        {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
        <Button type="button" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={busy} disabled={deleteImpact?.blocked} onClick={() => void confirmDelete()}>{deleteError ? "再試一次" : "確認刪除"}</Button>
        {deleteImpact?.blocked && <a href="#refunds">前往處理</a>}
        <Button type="button" variant="default" disabled={busy} onClick={() => { setDeleteImpact(null); setDeleteError(""); }}>取消</Button>
      </Modal>
    </section>}
  </main>;
}
