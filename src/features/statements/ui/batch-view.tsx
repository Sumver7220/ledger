"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button, Select, Skeleton, Stack } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { api, CONNECTION_FAILED_MESSAGE, failureText } from "@/shared/ui/api";
import { shortDate, signedMoney } from "@/shared/ui/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/shared/ui/idempotency-key";
import { FIELD_LABELS, needsAction, rangeLabel, type Category, type StatementMapping, type StatementBatch } from "./statement-shared";
import { StatementRowItem } from "./statement-row-item";

export function BatchView({ batchId }: { batchId: string }) {
  const router = useRouter();
  const confirmKey = useIdempotencyKey();
  const [batch, setBatch] = useState<StatementBatch | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [defaultCategoryId, setDefaultCategoryId] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api<StatementBatch>(`/api/v1/statement-imports/${batchId}`);
    if (!result.ok || !result.data) { setLoadState(result.status === 404 ? "missing" : "failed"); return; }
    setBatch(result.data);
    setLoadState("ready");
  }, [batchId]);

  useEffect(() => {
    void Promise.resolve().then(load);
    void api<Schemas["Settings"]>("/api/v1/settings").then((result) => {
      if (!result.ok || !result.data) return;
      const settings = result.data;
      setCategories(settings.categories.filter((category) => category.kind === "expense" && !category.archived));
      setDefaultCategoryId(settings.defaults.category && !settings.defaults.category.archived ? settings.defaults.category.categoryId : null);
    });
  }, [load]);

  if (loadState === "missing") return <main id="main-content" tabIndex={-1} className="page-wrap"><section role="alert" className="panel statement-missing"><h1>找不到這份帳單</h1><p>它可能已經取消，或不在你的帳本裡。</p><Link className="text-link" href="/reconcile">回到帳單對帳</Link></section></main>;
  if (!batch) {
    return <main id="main-content" tabIndex={-1} className="page-wrap">
      {loadState === "failed"
        ? <div className="notice-banner" role="alert"><p>目前無法載入帳單。</p><Button type="button" variant="default" onClick={() => { setLoadState("loading"); void load(); }}>重新載入</Button></div>
        : <Stack role="status" aria-label="正在載入帳單"><Skeleton height={44} /><Skeleton height={44} /></Stack>}
    </main>;
  }

  const mapping = batch.columnMapping ?? { date: "", amount: "", description: "" };
  const allDuplicate = batch.rows.length > 0 && batch.rows.every((row) => row.status === "duplicate");

  async function updateMapping(field: keyof StatementMapping, value: string) {
    if (!batch) return;
    const next = { ...mapping, [field]: value };
    if (new Set(Object.values(next)).size !== 3) { setError("日期、金額、摘要要對應到不同的欄位。"); return; }
    setError("");
    setBusy(true);
    const result = await api<StatementBatch>(`/api/v1/statement-imports/${batch.batchId}/column-mapping`, { method: "PUT", version: batch.version, body: next });
    if (result.ok) setBatch(result.data);
    else setError(failureText(result, "目前無法更新欄位對應，請稍後再試。"));
    setBusy(false);
  }

  async function confirmImport() {
    if (!batch) return;
    setBusy(true);
    setError("");
    const result = await api<StatementBatch>(`/api/v1/statement-imports/${batch.batchId}/confirm`, { method: "POST", idempotencyKey: confirmKey.keyFor(`confirm:${batch.batchId}`) });
    if (result.ok) {
      confirmKey.clear();
      setBatch(result.data);
    } else {
      setError(failureText(result, "目前無法確認匯入，請稍後再試。", CONNECTION_LOST_MESSAGE));
      if (result.status === 409) await load();
    }
    setBusy(false);
  }

  async function cancelPreview() {
    if (!batch) return;
    setBusy(true);
    setError("");
    const result = await api(`/api/v1/statement-imports/${batch.batchId}`, { method: "DELETE" });
    if (result.ok) { router.push("/reconcile"); return; }
    setBusy(false);
    setError(result.status === 0 ? CONNECTION_FAILED_MESSAGE : "目前無法取消，請稍後再試。");
  }

  const backLink = <Link className="debt-back-link" href="/reconcile"><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />帳單對帳</Link>;

  if (batch.status === "previewing") {
    const previewRows = batch.rows.filter((row) => row.status !== "duplicate").slice(0, 5);
    const duplicates = batch.rows.filter((row) => row.status === "duplicate");
    const newRowCount = batch.rows.length - duplicates.length;
    // 日期或金額讀不出來的列，確認匯入後會是「無法處理」；預覽時就先說清楚（R13）。
    const badRows = batch.rows.filter((row) => row.status !== "duplicate" && (row.transactionDate === null || row.amount === null));
    return <main id="main-content" tabIndex={-1} className="page-wrap statement-page">
      <div className="page-heading"><div>{backLink}<h1>帳單預覽</h1><p>{batch.fileName}</p></div></div>
      {error && <div className="notice-banner" role="alert"><p>{error}</p></div>}
      {allDuplicate && <div className="notice-banner" role="status"><p>這份帳單的每一列先前都匯入過了，不需要再匯入，也不會新增任何紀錄。</p></div>}
      <section className="panel statement-preview page-fill">
        <dl className="statement-summary">
          <div><dt>付款來源</dt><dd>{batch.paymentSource.name}</dd></div>
          <div><dt>筆數</dt><dd>{batch.rowCount}</dd></div>
          <div><dt>日期範圍</dt><dd>{rangeLabel(batch.dateFrom, batch.dateTo)}</dd></div>
          <div><dt>欄位</dt><dd>{batch.detectedColumns.join("、")}</dd></div>
        </dl>
        {!allDuplicate && <>
          <h2>欄位對應</h2>
          <p className="statement-help">對照下面的內容確認，選錯欄位會讓判定全部不準。</p>
          <div className="statement-mapping">
            {FIELD_LABELS.map(([field, label]) => <Select key={field} label={label} aria-label={label} value={mapping[field]} allowDeselect={false} disabled={busy} onChange={(value) => value && void updateMapping(field, value)} data={batch.detectedColumns.map((column) => ({ value: column, label: column }))} />)}
          </div>
          <h2>前 {previewRows.length} 列</h2>
          <div className="analysis-table-wrap" tabIndex={0} role="region" aria-label="帳單前幾列">
            <table className="statement-preview-table">
              <thead><tr><th scope="col">日期</th><th scope="col">摘要</th><th scope="col">金額</th></tr></thead>
              <tbody>{previewRows.map((row) => <tr key={row.rowId}>
                <td>{row.transactionDate ? shortDate(row.transactionDate) : <span className="statement-bad-cell">{row.rawCells[mapping.date] || "—"}</span>}</td>
                <td>{row.description || "—"}</td>
                <td>{row.amount === null ? <span className="statement-bad-cell">{row.rawCells[mapping.amount] || "—"}</span> : signedMoney(row.amount)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {newRowCount > previewRows.length && <p className="statement-help">另外還有 {newRowCount - previewRows.length} 列。</p>}
          {badRows.length > 0 && <p className="statement-help statement-bad-note">有 {badRows.length} 列的日期或金額無法讀取（{[...new Set(badRows.map((row) => row.reason ?? (row.transactionDate === null ? "日期不正確" : "金額不正確")))].join("、")}），確認匯入後這些列不會記帳。可以先修正檔案再重新上傳。</p>}
        </>}
        <div className="statement-actions">
          {allDuplicate
            ? <Button type="button" variant="default" loading={busy} onClick={() => void cancelPreview()}>關閉</Button>
            : <><Button type="button" variant="default" disabled={busy} onClick={() => void cancelPreview()}>取消</Button><Button type="button" loading={busy} onClick={() => void confirmImport()}>確認匯入</Button></>}
        </div>
      </section>
      {duplicates.length > 0 && <section className="panel statement-row-list" role="region" aria-label="處理帳單列">
        <h2>先前已匯入</h2>
        {duplicates.map((row) => <StatementRowItem key={row.rowId} batch={batch} row={row} mapping={mapping} categories={categories} defaultCategoryId={defaultCategoryId} onChanged={load} />)}
      </section>}
    </main>;
  }

  const count = (statuses: string[]) => batch.rows.filter((row) => statuses.includes(row.status)).length;
  const remaining = count(["suspected_match", "pending", "refund_pending"]);
  const unprocessable = count(["unprocessable"]);
  // 要動手的排前面，其餘維持帳單原本的順序。
  const orderedRows = [...batch.rows.filter((row) => needsAction(row.status)), ...batch.rows.filter((row) => !needsAction(row.status))];
  return <main id="main-content" tabIndex={-1} className="page-wrap statement-page">
    <div className="page-heading"><div>{backLink}<h1>{batch.paymentSource.name} 帳單</h1><p>{batch.fileName}・{batch.rows.length} 列・{rangeLabel(batch.dateFrom, batch.dateTo)}</p></div></div>
    {error && <div className="notice-banner" role="alert"><p>{error}</p></div>}
    {allDuplicate && <div className="notice-banner" role="status"><p>這份帳單的每一列先前都已匯入，以下顯示前次的處理結果，不會再新增交易。</p></div>}
    <section className="panel statement-progress" aria-label="處理進度">
      <p className="statement-progress-title">{remaining > 0 ? `還有 ${remaining} 筆要處理` : "這份帳單都處理完了"}</p>
      <dl className="statement-counts">
        <div><dt>疑似相符</dt><dd>{count(["suspected_match"])}</dd></div>
        <div><dt>待處理</dt><dd>{count(["pending"])}</dd></div>
        <div><dt>退款待處理</dt><dd>{count(["refund_pending"])}</dd></div>
        <div><dt>無法處理</dt><dd>{unprocessable}</dd></div>
        <div><dt>已完成</dt><dd>{count(["linked", "backfilled", "ignored", "refund_resolved"])}</dd></div>
      </dl>
      {unprocessable > 0 && <p className="statement-help">無法處理的列不會記帳。需要的話請手動記一筆，或修正檔案後重新上傳。</p>}
    </section>
    <section className="panel statement-row-list workbench-panel workbench-scroll page-fill" role="region" aria-label="處理帳單列" tabIndex={0}>
      {orderedRows.map((row) => <StatementRowItem key={row.rowId} batch={batch} row={row} mapping={mapping} categories={categories} defaultCategoryId={defaultCategoryId} onChanged={load} />)}
    </section>
  </main>;
}
