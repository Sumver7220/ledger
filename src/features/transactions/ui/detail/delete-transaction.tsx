"use client";

import { useState } from "react";
import { Button, Modal } from "@mantine/core";
import { Trash2 } from "lucide-react";
import type { Schemas } from "@/contracts";
import { api, failureText } from "@/shared/ui/api";
import { REQUEST_TIMEOUT } from "./request-timeout";

type DeleteImpact = Schemas["ChangeImpact"];

const DELETE_CONNECTION_ERROR = "連線失敗，這筆還沒刪除。請檢查連線後再試一次。";

/** 刪除紀錄：先問伺服器會影響什麼，確認後才刪除；伺服器說不能刪時只列出原因。 */
export function DeleteTransaction({ transaction, busy, setBusy, onDeleted }: {
  transaction: Schemas["Transaction"];
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onDeleted: () => void;
}) {
  const [deleteError, setDeleteError] = useState("");
  const [deleteImpact, setDeleteImpact] = useState<DeleteImpact | null>(null);

  async function openDeleteConfirmation() {
    if (busy) return;
    setDeleteError("");
    setBusy(true);
    const result = await api<DeleteImpact>("/api/v1/change-impact", {
      method: "POST",
      timeoutMs: REQUEST_TIMEOUT,
      body: { targetType: "transaction", targetId: transaction.transactionId, action: "delete" },
    });
    setBusy(false);
    // 斷線時不能毫無反應：留在明細頁並說明還沒刪除。
    if (!result.ok) { setDeleteError(failureText(result, "無法載入刪除影響，請稍後再試。", DELETE_CONNECTION_ERROR)); return; }
    setDeleteImpact(result.data);
  }

  async function confirmDelete() {
    if (deleteImpact?.blocked || busy) return;
    setDeleteError("");
    setBusy(true);
    const result = await api(`/api/v1/transactions/${transaction.transactionId}`, { method: "DELETE", timeoutMs: REQUEST_TIMEOUT, version: transaction.version });
    setBusy(false);
    if (!result.ok) { setDeleteError(failureText(result, "刪除失敗，請稍後再試。", DELETE_CONNECTION_ERROR)); return; }
    setDeleteImpact(null);
    onDeleted();
  }

  return <>
    <Button className="transaction-delete" type="button" variant="subtle" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={busy && !deleteImpact} onClick={() => void openDeleteConfirmation()}>刪除</Button>
    {!deleteImpact && deleteError && <p className="form-error" role="alert">{deleteError}</p>}
    <Modal opened={!!deleteImpact} onClose={() => { setDeleteImpact(null); setDeleteError(""); }} title={`刪除「${transaction.title}」？`} aria-label="確認刪除">
      {[...(deleteImpact?.effects ?? []), ...(deleteImpact?.blockingReasons ?? [])].map((effect, index) => <p key={`${index}-${effect.message}`}>{effect.message}</p>)}
      {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
      <Button type="button" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={busy} disabled={deleteImpact?.blocked} onClick={() => void confirmDelete()}>{deleteError ? "再試一次" : "確認刪除"}</Button>
      {deleteImpact?.blocked && <a href="#refunds">前往處理</a>}
      <Button type="button" variant="default" disabled={busy} onClick={() => { setDeleteImpact(null); setDeleteError(""); }}>取消</Button>
    </Modal>
  </>;
}
