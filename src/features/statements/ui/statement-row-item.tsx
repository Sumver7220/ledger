"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Select } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { api, failureText } from "@/shared/ui/api";
import { money, shortDate, signedMoney } from "@/shared/ui/format";
import { CategoryTiles } from "@/shared/ui/category-tiles";
import { detailHref } from "@/shared/ui/detail-return";
import { STATUS_LABELS, needsAction, type Category, type StatementMapping, type StatementRow, type StatementBatch } from "./statement-shared";

type RecordTransaction = Schemas["Transaction"];

const canUndo = (status: string) => ["linked", "backfilled", "ignored", "refund_resolved"].includes(status);
// 會刪掉資料的復原先就地確認；連結與忽略只是改回狀態，直接復原。
function undoWarning(row: StatementRow) {
  const amount = money(Math.abs(row.amount ?? 0));
  if (row.status === "backfilled") return `復原會刪除補記的支出 ${amount}，這一列回到待處理。`;
  if (row.status === "refund_resolved") return `復原會刪除這筆退款 ${amount}，原消費保留，可退金額會加回。`;
  return "";
}
const dateGap = (a: string, b: string | null) => (b ? Math.abs(Date.parse(a) - Date.parse(b)) : 0);
const amountText = (row: StatementRow, mapping: StatementMapping) => (row.amount === null ? row.rawCells[mapping.amount] : signedMoney(row.amount));
const candidateText = (candidate: StatementRow["candidates"][number]) => `${candidate.title}${candidate.kind === "split_payment" ? `（付款合計 ${money(candidate.paymentTotal ?? candidate.amount)}）` : ""}・${shortDate(candidate.transactionDate)}`;

// 狀態本身寫在右邊，這裡只補充需要說明的部分。
function verdictOf(row: StatementRow) {
  if (row.status === "suspected_match") {
    return row.candidates.length > 1 ? `疑似相符：有 ${row.candidates.length} 筆金額相同的紀錄` : `疑似相符：${row.candidates[0] ? candidateText(row.candidates[0]) : "既有交易"}`;
  }
  if (row.status === "unprocessable") return `無法處理：${row.reason ?? "資料格式錯誤"}`;
  return "";
}

export function StatementRowItem({ batch, row, mapping, categories, defaultCategoryId, onChanged }: {
  batch: StatementBatch;
  row: StatementRow;
  mapping: StatementMapping;
  categories: Category[];
  defaultCategoryId: string | null;
  onChanged: () => Promise<void>;
}) {
  const [panel, setPanel] = useState<"backfill" | "link" | "refund" | "undo" | null>(null);
  const [options, setOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rowDate = row.transactionDate;
  const rowAmount = Math.abs(row.amount ?? 0);
  // 同金額的消費可能不只一筆，日期最接近的排最前面。
  const candidates = [...row.candidates].sort((a, b) => dateGap(a.transactionDate, rowDate) - dateGap(b.transactionDate, rowDate));

  async function act(action: "link" | "backfill" | "ignore" | "refund" | "undo", body?: object) {
    setBusy(true);
    setError("");
    const result = await api(`/api/v1/statement-imports/${batch.batchId}/rows/${row.rowId}/${action}`, { method: "POST", body });
    if (result.ok) setPanel(null);
    else setError(failureText(result, "目前無法處理這一列，請稍後再試。"));
    // 失敗也重新讀取：這一列可能已經在別處處理過了。
    if (result.status !== 0) await onChanged();
    setBusy(false);
  }

  async function openPicker(kind: "link" | "refund") {
    setError("");
    setSelected(null);
    if (kind === "link" && candidates.length > 0) {
      setOptions(candidates.map((candidate) => ({ value: candidate.transactionId, label: candidateText(candidate) })));
      setPanel("link");
      return;
    }
    const result = await api<{ items: Array<{ transaction?: RecordTransaction }> }>(`/api/v1/records?recordType=expense&paymentSourceId=${batch.paymentSource.paymentSourceId}`);
    if (!result.ok || !result.data) { setError((!result.ok && result.message) || "目前無法讀取紀錄，請稍後再試。"); return; }
    const transactions = result.data.items.flatMap((item) => (item.transaction ? [item.transaction] : []));
    const eligible = kind === "link"
      ? transactions.filter((item) => item.reconciliationStatus !== "reconciled" && (item.kind === "expense" ? item.amount === rowAmount : item.kind === "split_payment" && item.paymentTotal === rowAmount))
      : transactions.filter((item) => item.kind === "expense" && item.refundableAmount >= rowAmount);
    eligible.sort((a, b) => dateGap(a.transactionDate, rowDate) - dateGap(b.transactionDate, rowDate));
    setOptions(eligible.map((item) => ({ value: item.transactionId, label: `${shortDate(item.transactionDate)}・${item.title}・${money(item.kind === "split_payment" ? item.paymentTotal ?? item.amount : item.amount)}${kind === "refund" ? `（可退 ${money(item.refundableAmount)}）` : ""}` })));
    setPanel(kind);
  }

  return <article className="row">
    <div className="title">{row.description || "（沒有摘要）"}</div>
    <div className="side"><span>{amountText(row, mapping)}</span><strong>{STATUS_LABELS[row.status] ?? row.status}</strong></div>
    <div className="meta">{rowDate ? shortDate(rowDate) : row.rawCells[mapping.date]}{verdictOf(row) && `・${verdictOf(row)}`}</div>
    {row.status === "duplicate" && row.previousResult && <small className="statement-previous">前次結果：<span className="statement-previous-result">{STATUS_LABELS[row.previousResult.status] ?? row.previousResult.status}</span></small>}
    {row.transactionId && <Link className="text-link statement-row-link" href={detailHref(row.transactionId, `/reconcile?${new URLSearchParams({ batch: batch.batchId })}`)}>查看支出</Link>}
    {!panel && needsAction(row.status) && <div className="row-actions">
      {row.status === "suspected_match" && candidates.length === 1 && <Button type="button" variant="light" color="ledger" loading={busy} onClick={() => void act("link", { transactionId: candidates[0]!.transactionId })}>連到 {candidates[0]!.title}</Button>}
      {row.status === "suspected_match" && candidates.length > 1 && <Button type="button" variant="light" color="ledger" onClick={() => void openPicker("link")}>選擇要連的紀錄</Button>}
      {row.status === "pending" && <Button type="button" variant="light" color="ledger" onClick={() => void openPicker("link")}>連到既有交易</Button>}
      {row.status === "refund_pending" && <Button type="button" variant="light" color="ledger" onClick={() => void openPicker("refund")}>選原消費</Button>}
      {row.status !== "refund_pending" && <Button type="button" variant="subtle" color="gray" disabled={busy} onClick={() => { setError(""); setSelected(categories.some((category) => category.categoryId === defaultCategoryId) ? defaultCategoryId : null); setPanel("backfill"); }}>補記</Button>}
      <Button type="button" variant="subtle" color="gray" disabled={busy} onClick={() => void act("ignore")}>忽略</Button>
    </div>}
    {!panel && canUndo(row.status) && <div className="row-actions">
      <Button type="button" variant="subtle" color="gray" loading={busy} aria-label={`復原「${row.description}」`} onClick={() => { setError(""); if (undoWarning(row)) setPanel("undo"); else void act("undo"); }}>復原</Button>
    </div>}
    {panel === "undo" && <div className="statement-undo statement-inline-form" role="group" aria-label={`確認復原「${row.description}」`}>
      <p>{undoWarning(row)}</p>
      <div className="statement-form-actions">
        <Button type="button" variant="default" disabled={busy} onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" color="brick" loading={busy} onClick={() => void act("undo")}>確認復原</Button>
      </div>
    </div>}
    {panel === "backfill" && <div className="statement-backfill statement-inline-form">
      <CategoryTiles categories={categories} value={selected} onChange={setSelected} />
      {!selected && <p className="statement-help">先選分類，才能補記這筆支出。</p>}
      <div className="statement-form-actions">
        <Button type="button" variant="default" disabled={busy} onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" disabled={!selected} loading={busy} onClick={() => void act("backfill", { categoryId: selected })}>補記</Button>
      </div>
    </div>}
    {(panel === "link" || panel === "refund") && <div className="statement-picker statement-inline-form">
      <Select label={panel === "link" ? "要連到哪一筆" : "這筆退款的原消費"} searchable value={selected} onChange={setSelected} allowDeselect={false} placeholder={options.length ? "選擇紀錄" : "沒有符合的紀錄"} data={options} disabled={options.length === 0} />
      {options.length === 0 && <small>{panel === "link" ? "同付款來源沒有金額相同、還沒對帳的支出。" : "同付款來源沒有可退金額足夠的一般支出。"}</small>}
      <div className="statement-form-actions">
        <Button type="button" variant="default" disabled={busy} onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" disabled={!selected} loading={busy} onClick={() => void act(panel, { transactionId: selected })}>{panel === "link" ? "確認連結" : "確認退款"}</Button>
      </div>
    </div>}
    {error && <p role="alert" className="form-error statement-row-error">{error}</p>}
  </article>;
}
