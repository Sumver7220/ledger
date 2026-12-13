"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button, FileInput, Select, Skeleton, Stack } from "@mantine/core";
import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/lib/use-ledger-form";
import type { Schemas } from "@/contracts";
import { money, shortDate, signedMoney } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { CategoryTiles } from "@/components/category-tiles";
import { detailHref } from "@/lib/detail-return";

type PaymentSource = Schemas["PaymentSource"];
type Category = Schemas["Category"];
type StatementMapping = Schemas["ColumnMapping"];
type StatementRow = Schemas["StatementRow"];
type StatementBatch = Schemas["StatementImport"];
type BatchSummary = Schemas["StatementImportSummary"];
type RecordTransaction = Schemas["RecordTransaction"];

const CONNECTION_FAILED = "連線失敗，這次沒有存到。請再試一次。";
const STATUS_LABELS: Record<string, string> = {
  pending: "待處理", suspected_match: "疑似相符", linked: "已連結", backfilled: "已補記",
  ignored: "已忽略", refund_pending: "退款待處理", refund_resolved: "已轉退款",
  unprocessable: "無法處理", duplicate: "先前已匯入",
};
const FIELD_LABELS: Array<[keyof StatementMapping, string]> = [["date", "日期"], ["amount", "金額"], ["description", "摘要"]];
const needsAction = (status: string) => ["suspected_match", "pending", "refund_pending"].includes(status);
const canUndo = (status: string) => ["linked", "backfilled", "ignored", "refund_resolved"].includes(status);
// 會刪掉資料的復原先就地確認；連結與忽略只是改回狀態，直接復原。
function undoWarning(row: StatementRow) {
  const amount = money(Math.abs(row.amount ?? 0));
  if (row.status === "backfilled") return `復原會刪除補記的支出 ${amount}，這一列回到待處理。`;
  if (row.status === "refund_resolved") return `復原會刪除這筆退款 ${amount}，原消費保留，可退金額會加回。`;
  return "";
}
const dateGap = (a: string, b: string | null) => (b ? Math.abs(Date.parse(a) - Date.parse(b)) : 0);
const rangeLabel = (from: string | null | undefined, to: string | null | undefined) => (from && to ? `${shortDate(from)}至 ${shortDate(to)}` : "無有效日期");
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

function StatementRowItem({ batch, row, mapping, categories, defaultCategoryId, onChanged }: {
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
    try {
      const response = await fetch(`/api/v1/statement-imports/${batch.batchId}/rows/${row.rowId}/${action}`, {
        method: "POST",
        ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
      }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        setError(result?.error?.message ?? "目前無法處理這一列，請稍後再試。");
      } else {
        setPanel(null);
      }
      // 失敗也重新讀取：這一列可能已經在別處處理過了。
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function openPicker(kind: "link" | "refund") {
    setError("");
    setSelected(null);
    if (kind === "link" && candidates.length > 0) {
      setOptions(candidates.map((candidate) => ({ value: candidate.transactionId, label: candidateText(candidate) })));
      setPanel("link");
      return;
    }
    const response = await fetch(`/api/v1/records?recordType=expense&paymentSourceId=${batch.paymentSource.paymentSourceId}`, { cache: "no-store" }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (!response?.ok || !Array.isArray(result?.items)) { setError(result?.error?.message ?? "目前無法讀取紀錄，請稍後再試。"); return; }
    const transactions = (result.items as Array<{ transaction?: RecordTransaction }>).flatMap((item) => (item.transaction ? [item.transaction] : []));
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

function BatchView({ batchId }: { batchId: string }) {
  const router = useRouter();
  const confirmKey = useIdempotencyKey();
  const [batch, setBatch] = useState<StatementBatch | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [defaultCategoryId, setDefaultCategoryId] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(`/api/v1/statement-imports/${batchId}`, { cache: "no-store" }).catch(() => null);
    if (response?.status === 404) { setLoadState("missing"); return; }
    const result = response?.ok ? await response.json().catch(() => null) as StatementBatch | null : null;
    if (!result) { setLoadState("failed"); return; }
    setBatch(result);
    setLoadState("ready");
  }, [batchId]);

  useEffect(() => {
    void Promise.resolve().then(load);
    void fetch("/api/v1/settings", { cache: "no-store" }).catch(() => null).then(async (response) => {
      if (!response?.ok) return;
      const settings = await response.json() as Schemas["Settings"];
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
    try {
      const response = await fetch(`/api/v1/statement-imports/${batch.batchId}/column-mapping`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": String(batch.version) },
        body: JSON.stringify(next),
      }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      const result = await response.json().catch(() => null);
      if (!response.ok) { setError(result?.error?.message ?? "目前無法更新欄位對應，請稍後再試。"); return; }
      setBatch(result);
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!batch) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/statement-imports/${batch.batchId}/confirm`, { method: "POST", headers: { "idempotency-key": confirmKey.keyFor(`confirm:${batch.batchId}`) } }).catch(() => null);
      if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(result?.error?.message ?? "目前無法確認匯入，請稍後再試。");
        if (response.status === 409) await load();
        return;
      }
      confirmKey.clear();
      setBatch(result);
    } finally {
      setBusy(false);
    }
  }

  async function cancelPreview() {
    if (!batch) return;
    setBusy(true);
    setError("");
    const response = await fetch(`/api/v1/statement-imports/${batch.batchId}`, { method: "DELETE" }).catch(() => null);
    if (response?.ok) { router.push("/reconcile"); return; }
    setBusy(false);
    setError(response ? "目前無法取消，請稍後再試。" : CONNECTION_FAILED);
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

function batchStatusText(item: BatchSummary) {
  if (item.status === "previewing") return "還沒確認匯入";
  const counts = item.counts as Record<string, number>;
  const remaining = (counts.suspected_match ?? 0) + (counts.pending ?? 0) + (counts.refund_pending ?? 0);
  return remaining > 0 ? `還有 ${remaining} 筆要處理` : "都處理完了";
}

function ImportHome() {
  const router = useRouter();
  const [sources, setSources] = useState<PaymentSource[] | null>(null);
  const [batches, setBatches] = useState<BatchSummary[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // 伺服器認不出欄位名稱時才出現欄位對應，這時三個都要選。
  const [unknownColumns, setUnknownColumns] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const form = useLedgerForm({
    initialValues: { paymentSourceId: null as string | null, file: null as File | null, date: null as string | null, amount: null as string | null, description: null as string | null },
    validate: {
      paymentSourceId: isNotEmpty("請選擇付款來源。"),
      file: isNotEmpty("請選擇帳單檔案。"),
      date: (value) => unknownColumns && !value ? "請選擇日期是哪一欄。" : null,
      amount: (value) => unknownColumns && !value ? "請選擇金額是哪一欄。" : null,
      description: (value) => unknownColumns && !value ? "請選擇摘要是哪一欄。" : null,
    },
  });
  const paymentSourceId = form.useWatchValue("paymentSourceId");
  const file = form.useWatchValue("file");
  const [showAllBatches, setShowAllBatches] = useState(false);
  const HISTORY_LIMIT = 5;

  const load = useCallback(async () => {
    const [settingsResponse, batchesResponse] = await Promise.all([
      fetch("/api/v1/settings", { cache: "no-store" }).catch(() => null),
      fetch("/api/v1/statement-imports", { cache: "no-store" }).catch(() => null),
    ]);
    if (!settingsResponse?.ok || !batchesResponse?.ok) { setLoadFailed(true); return; }
    const settings = await settingsResponse.json() as Schemas["Settings"];
    const list = await batchesResponse.json() as Schemas["StatementImportList"];
    const cards = settings.paymentSources.filter((source) => source.sourceType === "credit_card" && !source.archived);
    setSources(cards);
    // 使用者還沒選時才帶入第一張信用卡。
    if (!form.getValues().paymentSourceId && cards[0]) form.setFieldValue("paymentSourceId", cards[0].paymentSourceId);
    setBatches(list.items);
    setLoadFailed(false);
  // useForm 回傳的物件每次 render 都不同，放進相依會讓 load 每次都重建、一直重新載入；這裡只用它帶入預設的信用卡。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  // 換檔案時，之前那份的欄位對應與錯誤都不算數。
  const fileProps = form.getInputProps("file");
  function chooseFile(next: File | null) {
    fileProps.onChange(next);
    setUnknownColumns(null);
    form.setValues({ date: null, amount: null, description: null });
    setError("");
  }

  async function upload(values: typeof form.values) {
    const chosenFile = values.file!;
    const mapping = { date: values.date, amount: values.amount, description: values.description } as StatementMapping;
    // 跨欄位的檢查：三個要對應到不同的欄位。
    if (unknownColumns && new Set(Object.values(mapping)).size !== 3) { setError("日期、金額、摘要要對應到不同的欄位。"); return; }
    setError("");
    const body = new FormData();
    body.set("paymentSourceId", values.paymentSourceId!);
    body.set("file", chosenFile);
    if (unknownColumns) body.set("columnMapping", JSON.stringify(mapping));
    const response = await fetch("/api/v1/statement-imports", { method: "POST", body }).catch(() => null);
    if (!response) { setError(CONNECTION_FAILED); return; }
    const result = await response.json().catch(() => null);
    if (response.ok) { router.push(`/reconcile?batch=${encodeURIComponent(result.batchId)}`); return; }
    if (result?.error?.code === "STATEMENT_COLUMNS_MISSING" && !unknownColumns) {
      // 銀行的欄位名稱各不相同：認不出來時讓使用者自己對應，而不是直接拒絕。
      const firstLine = (await chosenFile.text()).replace(/^﻿/, "").split(/\r?\n/)[0] ?? "";
      const columns = firstLine.split(/[,;]/).map((column) => column.trim().replace(/^"|"$/g, "")).filter(Boolean);
      if (columns.length >= 3) {
        setUnknownColumns(columns);
        setError("認不出這份帳單的欄位名稱，請選擇日期、金額和摘要各是哪一欄。");
        return;
      }
    }
    setError(result?.error?.message ?? "目前無法上傳帳單，請稍後再試。");
  }

  if (loadFailed && !sources) {
    return <main id="main-content" tabIndex={-1} className="page-wrap statement-page">
      <div className="page-heading"><div><h1>帳單對帳</h1></div></div>
      <div className="notice-banner" role="alert"><p>目前無法載入帳單對帳。</p><Button type="button" variant="default" onClick={() => void load()}>重新載入</Button></div>
    </main>;
  }

  return <main id="main-content" tabIndex={-1} className="page-wrap statement-page">
    <div className="page-heading"><div><h1>帳單對帳</h1><p>上傳信用卡帳單，逐筆確認哪些記過了、哪些漏記。確認前不會改動帳本。</p></div></div>
    <div className="card-row reconcile-layout page-fill">
      <section className="panel statement-upload">
        <h2>匯入帳單</h2>
        {sources?.length === 0
          ? <p className="statement-help">還沒有信用卡付款來源。請先到<Link className="text-link" href="/settings/payment-sources">設定的付款來源</Link>新增一張信用卡。</p>
          : <form className="form-stack" noValidate onSubmit={form.onSubmit(upload, (errors) => { const first = ["paymentSourceId", "file", "date", "amount", "description"].find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); })}>
            <Select label="付款來源" aria-label="付款來源" allowDeselect={false} withAsterisk placeholder="選擇付款來源" data={(sources ?? []).map((source) => ({ value: source.paymentSourceId, label: source.name }))} key={form.key("paymentSourceId")} {...form.getInputProps("paymentSourceId")} />
            <FileInput className="statement-file-picker" label="帳單 CSV" placeholder="選擇 CSV 檔案" accept=".csv,text/csv" key={form.key("file")} {...fileProps} onChange={chooseFile} />
            {unknownColumns && FIELD_LABELS.map(([field, label]) => <Select key={form.key(field)} label={label} aria-label={`${label}欄位`} placeholder="選擇欄位" allowDeselect={false} withAsterisk data={unknownColumns} {...form.getInputProps(field)} />)}
            {error && <p role="alert" className="form-error">{error}</p>}
            <Button type="submit" loading={form.submitting} disabled={!file || !paymentSourceId}>上傳並預覽</Button>
          </form>}
      </section>
      <section className="panel statement-history" aria-label="匯入紀錄">
        <h2>匯入紀錄</h2>
        {!batches
          ? <Stack role="status" aria-label="正在載入匯入紀錄"><Skeleton height={40} /><Skeleton height={40} /></Stack>
          : batches.length === 0
            ? <><p className="statement-help">還沒有匯入過帳單。</p><p className="statement-help">從「匯入帳單」上傳信用卡帳單，確認後的每次匯入都會列在這裡。</p></>
            : <>
              {/* 只先列最近幾份；要處理的狀態才用重點色。 */}
              <div className="statement-history-list">{(showAllBatches ? batches : batches.slice(0, HISTORY_LIMIT)).map((item) => <Link className="statement-history-row" key={item.batchId} href={`/reconcile?batch=${item.batchId}`}>
                <span className="statement-history-main"><strong>{item.fileName}</strong><small>{item.paymentSource.name}・{rangeLabel(item.dateFrom, item.dateTo)}・{item.rowCount} 列</small></span>
                <span className={`statement-history-status${batchStatusText(item) === "都處理完了" ? " done" : ""}`}>{batchStatusText(item)}</span>
              </Link>)}</div>
              {batches.length > HISTORY_LIMIT && <Button type="button" variant="subtle" color="gray" className="statement-history-more" aria-expanded={showAllBatches} onClick={() => setShowAllBatches(!showAllBatches)}>{showAllBatches ? "只看最近 5 份" : `顯示全部 ${batches.length} 份`}</Button>}
            </>}
      </section>
    </div>
  </main>;
}

export function StatementReconciliationWorkspace({ batchId }: { batchId?: string }) {
  return batchId ? <BatchView batchId={batchId} /> : <ImportHome />;
}
