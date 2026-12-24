"use client";

import { useState } from "react";
import { Button } from "@mantine/core";
import { Trash2 } from "lucide-react";
import type { Schemas } from "@/contracts";
import { api, failureText } from "@/shared/ui/api";
import { money, shortDate } from "@/shared/ui/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/shared/ui/idempotency-key";
import { RefundEditor, type RefundInput } from "./refund-editor";

type Transaction = Schemas["Transaction"];
type Refund = Transaction["refunds"][number];

/** 退款紀錄：列出、新增、修改與刪除退款。錯誤由頁面保管，因為儲存分攤時也要清掉。 */
export function RefundSection({ transaction, locked, busy, setBusy, error: refundError, setError: setRefundError, onSaved, onRemoved }: {
  transaction: Transaction;
  locked: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  error: string;
  setError: (error: string) => void;
  onSaved: (next: Transaction) => void;
  onRemoved: (next: Transaction) => void;
}) {
  const [editingRefund, setEditingRefund] = useState(false);
  // null 表示新增；有值時是在修改那一筆退款。
  const [refundTarget, setRefundTarget] = useState<Refund | null>(null);
  const [deletingRefundId, setDeletingRefundId] = useState<string | null>(null);
  const [refundNotice, setRefundNotice] = useState("");
  // 每次打開退款表單都換一個編號，讓表單重新掛載、從這次的初始值開始。
  const [refundFormId, setRefundFormId] = useState(0);
  const refundKey = useIdempotencyKey();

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
    if (busy) return;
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
    const result = await api<{ transaction: Transaction }>(endpoint, {
      method: editing ? "PATCH" : "POST",
      ...(editing ? { version: transaction.version } : { idempotencyKey: refundKey.keyFor(endpoint + payload) }),
      body: payload,
    });
    if (!result.ok) {
      setBusy(false);
      setRefundError(failureText(result, "儲存退款失敗", CONNECTION_LOST_MESSAGE));
      return;
    }
    if (!editing) refundKey.clear();
    // 退款會改變交易版本，用回應裡的最新交易，之後的修改才不會版本衝突。
    onSaved(result.data!.transaction);
    setBusy(false);
    setEditingRefund(false);
    setRefundTarget(null);
    setRefundNotice(editing ? "退款已更新" : "已記錄退款");
  }

  async function deleteRefund(refundId: string) {
    setBusy(true);
    setRefundError("");
    setRefundNotice("");
    const result = await api<Transaction>(`/api/v1/transactions/${transaction.transactionId}/refunds/${refundId}`, { method: "DELETE", version: transaction.version });
    setBusy(false);
    if (!result.ok) { setRefundError(failureText(result, "刪除退款失敗", CONNECTION_LOST_MESSAGE)); return; }
    onRemoved(result.data!);
    setDeletingRefundId(null);
    setRefundNotice("退款已刪除");
  }

  return <section className="transaction-refunds" id="refunds" aria-label="退款紀錄">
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
  </section>;
}
