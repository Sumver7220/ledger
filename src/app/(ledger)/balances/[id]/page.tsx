"use client";

import Link from "next/link";
import { FormEvent, use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, Trash2 } from "lucide-react";
import { Button, Modal, TextInput } from "@mantine/core";
import { AmountInput } from "@/components/amount-input";
import { amountRule, useNumberField } from "@/components/use-number-field";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { SettlementForm } from "@/components/debt-settlement-form";
import { counterpartyLabel, debtKindLabel, debtStatusLabel, settleVerb } from "@/lib/debt-labels";
import { ntd, shortDate, taipeiToday } from "@/lib/format";
import { detailHref } from "@/lib/detail-return";

type Debt = Schemas["DebtDetail"];
type Settlement = Debt["settlements"][number];
type DeleteImpact = { blocked: boolean; blockingReasons: Array<{ message: string }> };

const CONNECTION_FAILED = "連線失敗，這次沒有存到。請再試一次。";

function SettlementRow({ debt, settlement, verb, onChanged, onStale }: {
  debt: Debt;
  settlement: Settlement;
  verb: string;
  onChanged: (detail: Debt) => void;
  onStale: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const amount = useNumberField(settlement.amount, amountRule(1));
  const [settledOn, setSettledOn] = useState(settlement.settledOn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = `/api/v1/debts/${debt.debtId}/settlements/${settlement.settlementId}`;
  const label = `${shortDate(settlement.settledOn)} ${verb}`;

  async function send(init: RequestInit, onDone: () => void) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { ...init, headers: { ...init.headers, "if-match": String(debt.version) } }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(result?.error?.message ?? "目前無法儲存，請稍後再試。");
        if (response.status === 409) await onStale();
        return;
      }
      onDone();
      onChanged(result);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const value = amount.validate();
    if (value === null) return;
    void send(
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: value, settledOn }) },
      () => setEditing(false),
    );
  }

  return <li>
    <div className="settlement-history-row">
      <span>{shortDate(settlement.settledOn)} {verb}</span>
      <strong>{ntd(settlement.amount)}</strong>
      {!editing && <div className="settlement-history-actions">
        <Button type="button" size="xs" variant="default" aria-label={`修改 ${label}`} onClick={() => { amount.reset(settlement.amount); setSettledOn(settlement.settledOn); setError(""); setEditing(true); }}>修改</Button>
        <Button type="button" size="xs" variant="subtle" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} aria-label={`刪除 ${label}`} onClick={() => { setError(""); setConfirmingDelete(true); }}>刪除</Button>
      </div>}
    </div>
    {editing && <form className="settlement-edit-form" onSubmit={submit}>
      <div className="settlement-form-fields">
        <AmountInput label={`${verb}金額`} {...amount.props} />
        <DatePickerInput label="日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} valueFormat="YYYY年M月D日" value={settledOn} onChange={(value) => { if (value) setSettledOn(value); }} required />
      </div>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="settlement-form-actions settlement-form-actions-end">
        <span>
          <Button type="button" variant="default" onClick={() => setEditing(false)}>取消</Button>
          <Button type="submit" loading={busy}>儲存</Button>
        </span>
      </div>
    </form>}
    {!editing && error && <p role="alert" className="form-error">{error}</p>}
    <Modal opened={confirmingDelete} onClose={() => setConfirmingDelete(false)} title="刪除這筆結清？">
      <p className="debt-modal-text">{label} {ntd(settlement.amount)} 會被刪除，這筆金額會加回剩餘。</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="debt-modal-actions">
        <Button type="button" variant="default" onClick={() => setConfirmingDelete(false)}>取消</Button>
        <Button type="button" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={busy} onClick={() => void send({ method: "DELETE" }, () => setConfirmingDelete(false))}>確認刪除</Button>
      </div>
    </Modal>
  </li>;
}

function DebtEditForm({ debt, onSaved, onCancel, onStale }: {
  debt: Debt;
  onSaved: (detail: Debt) => void;
  onCancel: () => void;
  onStale: () => Promise<void>;
}) {
  const amount = useNumberField(debt.originalAmount, amountRule(1));
  const [occurredOn, setOccurredOn] = useState(debt.occurredOn);
  const [dueOn, setDueOn] = useState<string | null>(debt.dueOn);
  const [description, setDescription] = useState(debt.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const originalAmount = amount.validate();
    if (originalAmount === null) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/debts/${debt.debtId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(debt.version) },
        body: JSON.stringify({ originalAmount, occurredOn, dueOn, description: description.trim() || null }),
      }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(result?.error?.message ?? "目前無法儲存，請稍後再試。");
        if (response.status === 409) await onStale();
        return;
      }
      onSaved(result);
    } finally {
      setBusy(false);
    }
  }

  return <form className="debt-edit-form" aria-label="修改往來款" onSubmit={(event) => void submit(event)}>
    <AmountInput label="原始金額" {...amount.props} />
    <DatePickerInput label="日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} valueFormat="YYYY年M月D日" value={occurredOn} onChange={(value) => { if (value) setOccurredOn(value); }} required />
    <DatePickerInput label="到期日" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} clearable valueFormat="YYYY年M月D日" value={dueOn} onChange={setDueOn} />
    <TextInput label="備註" maxLength={200} value={description} onChange={(event) => setDescription(event.currentTarget.value)} />
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="debt-edit-actions">
      <Button type="button" variant="default" onClick={onCancel}>取消</Button>
      <Button type="submit" loading={busy}>儲存</Button>
    </div>
  </form>;
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [debt, setDebt] = useState<Debt | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [settling, setSettling] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [deleteImpact, setDeleteImpact] = useState<DeleteImpact | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch(`/api/v1/debts/${id}`, { cache: "no-store" }).catch(() => null);
    if (!response) { setLoadState("failed"); return; }
    if (response.status === 403 || response.status === 404) { setLoadState("missing"); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) { setLoadState("failed"); return; }
    setDebt(result as Debt);
    setLoadState("ready");
  }, [id]);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function openDeleteConfirmation() {
    if (!debt) return;
    setActionError("");
    setDeleteError("");
    const response = await fetch("/api/v1/change-impact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetType: "debt", targetId: debt.debtId, action: "delete" }),
    }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (response?.ok) setDeleteImpact(result);
    else setActionError("目前無法確認刪除影響，請稍後再試。");
  }

  async function confirmDelete() {
    if (!debt) return;
    setDeleting(true);
    setDeleteError("");
    const response = await fetch(`/api/v1/debts/${debt.debtId}`, { method: "DELETE", headers: { "if-match": String(debt.version) } }).catch(() => null);
    if (response?.ok) {
      router.push("/balances");
      return;
    }
    setDeleting(false);
    const result = await response?.json().catch(() => null);
    setDeleteError(result?.error?.message ?? CONNECTION_FAILED);
    if (response?.status === 409) await load();
  }

  if (loadState === "missing") return <main id="main-content" tabIndex={-1} className="page-wrap"><section role="alert" className="panel debt-missing"><h1>無權存取此資料</h1><p>這筆往來款不存在，或不在你的帳本裡。</p><Link className="text-link" href="/balances">回到往來款</Link></section></main>;
  if (!debt) {
    return <main id="main-content" tabIndex={-1} className="page-wrap">
      {loadState === "failed"
        ? <div className="notice-banner" role="alert"><p>目前無法載入往來明細。</p><Button type="button" variant="default" onClick={() => { setLoadState("loading"); void load(); }}>重新載入</Button></div>
        : <p role="status">載入往來明細中…</p>}
    </main>;
  }

  const today = taipeiToday();
  const verb = settleVerb(debt.side);
  const updated = (detail: Debt) => { setDebt(detail); setNotice("已更新。"); };

  return <main id="main-content" tabIndex={-1} className="page-wrap debt-detail-page">
    <div className="page-heading">
      <div>
        <Link className="debt-back-link" href={`/balances?side=${debt.side}`}><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />往來款</Link>
        <h1>{counterpartyLabel(debt.counterparty)}</h1>
        <p>{debtKindLabel(debt)}・{shortDate(debt.occurredOn)}{debt.dueOn ? `・到期 ${shortDate(debt.dueOn)}` : ""}</p>
      </div>
    </div>

    <section className="panel debt-detail-panel" aria-label="往來明細">
      {debt.sourceTransactionId && debt.description && <p className="debt-source">此往來由「{debt.description}」產生</p>}
      {!debt.sourceTransactionId && debt.description && <p className="debt-source">{debt.description}</p>}
      <div className="debt-figures">
        <div className="debt-figure debt-figure-main"><span>剩餘</span><strong>{ntd(debt.remainingAmount)}</strong><small className={debt.overdue ? "overdue" : undefined}>{debtStatusLabel(debt, today)}</small></div>
        <div className="debt-figure-rest">
          <div className="debt-figure"><span>原始金額</span><strong>{ntd(debt.originalAmount)}</strong></div>
          <div className="debt-figure"><span>已結清</span><strong>{ntd(debt.settledAmount)}</strong></div>
          <div className="debt-figure"><span>退款抵減</span><strong>{ntd(debt.refundOffsetAmount)}</strong></div>
        </div>
      </div>

      {notice && <p role="status" className="form-success">{notice}</p>}
      {actionError && <p role="alert" className="form-error">{actionError}</p>}

      {settling
        ? <SettlementForm debtId={debt.debtId} verb={verb} remaining={debt.remainingAmount} onCancel={() => setSettling(false)} onSaved={(detail, amount) => { setDebt(detail); setSettling(false); setNotice(`已記下${verb} ${ntd(amount)}。`); }} />
        : editing
          ? <DebtEditForm debt={debt} onCancel={() => setEditing(false)} onStale={load} onSaved={(detail) => { setEditing(false); updated(detail); }} />
          : <div className="debt-detail-actions">
            {debt.remainingAmount > 0 && <Button type="button" variant="light" color="ledger" onClick={() => { setNotice(""); setSettling(true); }}>{verb}款項</Button>}
            {debt.sourceTransactionId && <Link className="text-link" href={detailHref(debt.sourceTransactionId, `/balances/${debt.debtId}`)}>回到原付款</Link>}
            {debt.managedBy === "manual" && <>
              <Button type="button" variant="default" onClick={() => { setNotice(""); setEditing(true); }}>修改</Button>
              <Button type="button" variant="subtle" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} onClick={() => void openDeleteConfirmation()}>刪除</Button>
            </>}
          </div>}
    </section>

    <section className="panel debt-history-panel page-fill" id="settlements" aria-label="結清歷史">
      <h2>結清歷史</h2>
      {debt.settlements.length === 0
        ? <p className="debt-history-empty">還沒有{verb}紀錄。</p>
        : <ul className="settlement-history">{debt.settlements.map((settlement) => <SettlementRow key={settlement.settlementId} debt={debt} settlement={settlement} verb={verb} onChanged={updated} onStale={load} />)}</ul>}
      {debt.refundOffsets.length > 0 && <>
        <h2 className="debt-offsets-title">退款抵減</h2>
        <ul className="settlement-history debt-offsets">{debt.refundOffsets.map((offset) => <li key={offset.refundId}><div className="settlement-history-row"><span><Link className="text-link" href={detailHref(offset.transactionId, `/balances/${debt.debtId}`)}>{shortDate(offset.refundDate)} 退款</Link></span><strong>{ntd(offset.amount)}</strong></div></li>)}</ul>
      </>}
    </section>

    <Modal opened={!!deleteImpact} onClose={() => setDeleteImpact(null)} title="確認刪除" aria-label="確認刪除">
      {deleteImpact?.blockingReasons.map((reason) => <p className="debt-modal-text" key={reason.message}>{reason.message}</p>)}
      {deleteImpact && !deleteImpact.blocked && <p className="debt-modal-text">這筆往來款會被刪除，合計會重新計算。</p>}
      {deleteImpact?.blocked && <a className="text-link" href="#settlements" onClick={() => setDeleteImpact(null)}>前往處理</a>}
      {deleteError && <p role="alert" className="form-error">{deleteError}</p>}
      <div className="debt-modal-actions">
        <Button type="button" variant="default" onClick={() => setDeleteImpact(null)}>取消</Button>
        <Button type="button" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={deleting} disabled={deleteImpact?.blocked} onClick={() => void confirmDelete()}>確認刪除</Button>
      </div>
    </Modal>
  </main>;
}
