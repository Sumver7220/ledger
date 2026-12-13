"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button, Checkbox, FileInput, Modal, NumberInput } from "@mantine/core";
import { MonthPickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { money, signedMoney } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";

type ImportKind = Schemas["DataImportKind"];
type PlanChoice = Schemas["DataImportPlanChoice"];
type PrototypeChoices = Schemas["DataImportChoices"];
type ImportJob = Schemas["DataImport"];

const CONNECTION_FAILED = "連線失敗，這次沒有完成。請再試一次。";
const monthPickerProps = { placeholder: "選擇月份", valueFormat: "YYYY年M月", defaultLevel: "year", maxLevel: "year", monthsListFormat: "M月", yearLabelFormat: "YYYY年", ariaLabels: { nextYear: "下一年", previousYear: "上一年" } } as const;

export function DataImportWorkspace({ initialKind }: { initialKind: ImportKind }) {
  const router = useRouter();
  const confirmKey = useIdempotencyKey();
  const [job, setJob] = useState<ImportJob | null>(null);
  const [error, setError] = useState("");
  const [errorHint, setErrorHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [choices, setChoices] = useState<PrototypeChoices>({ plans: [] });
  // 選擇會逐項存檔，每次存檔版本都會加一。排隊送出，才不會拿舊版本撞到版本衝突，確認時也不會漏掉還在存的選擇。
  const latestVersion = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const planChoices = choices.plans ?? [];
  const prototype = initialKind === "prototype";
  // 核對表的兩欄：備份檔裡的內容 vs. 寫入帳本後的內容。
  // 原型匯入沿用規格的「來源／正式版」；完整備份還原改用不會誤解的「備份檔／還原後帳本」（R09）。
  const sourceLabel = prototype ? "來源" : "備份檔";
  const importedLabel = prototype ? "正式版" : "還原後帳本";

  function clearError() {
    setError("");
    setErrorHint("");
  }

  function showJob(next: ImportJob) {
    latestVersion.current = next.version;
    setJob(next);
  }

  async function exportBackup() {
    setExporting(true);
    clearError();
    try {
      const response = await fetch("/api/v1/backup", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      const fileName = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "personal-ledger-backup.json";
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("目前無法匯出備份，請稍後再試。");
    } finally {
      setExporting(false);
    }
  }

  async function uploadBackup(file: File) {
    setBusy(true);
    clearError();
    setJob(null);
    setChoices({ plans: [] });
    const form = new FormData();
    form.set("kind", initialKind);
    form.set("file", file);
    try {
      const response = await fetch("/api/v1/data-imports", { method: "POST", body: form }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error?.message ?? "目前無法讀取這個檔案，請稍後再試。");
        if (body?.error?.code === "BACKUP_INVALID") setErrorHint(prototype ? "請確認選的是原型頁面匯出的 JSON。" : "請確認選的是設定頁「匯出完整備份」產生的檔案。帳本沒有任何改動。");
        return;
      }
      const current = body as ImportJob;
      showJob(current);
      const saved = current.choices ?? { plans: [] };
      setChoices({ budgetMonth: saved.budgetMonth, plans: saved.plans ?? [] });
    } finally {
      setBusy(false);
      setSelectedFile(null);
    }
  }

  function saveChoices(next: PrototypeChoices) {
    setChoices(next);
    if (!job || job.kind !== "prototype") return;
    clearError();
    const ready = (next.plans ?? []).filter((choice) => {
      if (choice.include === false) return true;
      const plan = job.preview.plans?.find((item) => item.legacyKey === choice.legacyKey);
      return !!choice.startMonth && (plan?.kind !== "installment" || Number.isSafeInteger(choice.processedPeriods));
    });
    const payload = JSON.stringify({ budgetMonth: next.budgetMonth || undefined, plans: ready });
    saveQueue.current = saveQueue.current.then(async () => {
      const response = await fetch(`/api/v1/data-imports/${job.importId}/choices`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": String(latestVersion.current) },
        body: payload,
      }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) { setError(body?.error?.message ?? "目前無法儲存選擇，請稍後再試。"); return; }
      showJob(body as ImportJob);
    });
  }

  function updatePlan(key: string, field: keyof PlanChoice, value: string | number | boolean) {
    const previous = planChoices.find((item) => item.legacyKey === key);
    saveChoices({ ...choices, plans: [...planChoices.filter((item) => item.legacyKey !== key), { legacyKey: key, include: true, ...previous, [field]: value }] });
  }

  async function cancelImport() {
    if (!job) return;
    setBusy(true);
    clearError();
    await saveQueue.current;
    const response = await fetch(`/api/v1/data-imports/${job.importId}/cancel`, { method: "POST" }).catch(() => null);
    if (response?.ok) { router.replace("/settings/data"); return; }
    setBusy(false);
    setError(response ? "目前無法取消，請稍後再試。" : CONNECTION_FAILED);
  }

  async function confirmImport() {
    if (!job) return;
    setBusy(true);
    clearError();
    try {
      await saveQueue.current;
      const response = await fetch(`/api/v1/data-imports/${job.importId}/confirm`, { method: "POST", headers: { "idempotency-key": confirmKey.keyFor(`confirm:${job.importId}`) } }).catch(() => null);
      if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
      const body = await response.json().catch(() => null);
      if (!response.ok) { setError(body?.error?.message ?? "目前無法完成，請稍後再試。"); return; }
      confirmKey.clear();
      showJob(body as ImportJob);
      setConfirmingRestore(false);
    } finally {
      setBusy(false);
    }
  }

  const plans = job?.preview.plans ?? [];
  const unrecognized = job?.preview.unrecognized ?? [];
  const sourceTotal = (job?.preview.transactions.expenseTotal ?? 0) + (job?.preview.transactions.incomeTotal ?? 0);
  const replace = job?.preview.replaceSummary;
  const report = job?.diffReport;
  const previewing = job?.status === "previewing";
  const errorBanner = error && <div className="notice-banner import-error" role="alert"><p>{error}</p></div>;

  return <main id="main-content" tabIndex={-1} className="page-wrap import-page">
    <div className="page-heading"><div><Link className="debt-back-link" href="/settings/data"><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />資料與備份</Link><h1>{prototype ? "原型資料接續" : "從完整備份還原"}</h1><p>{prototype ? "把舊版頁面匯出的備份搬進正式版。確認前帳本不會改動，舊版裡的資料也不會被動到。" : "用設定頁「匯出完整備份」產生的檔案取代整本帳本。確認前帳本不會改動。"}</p></div></div>

    {!job && <section className="panel import-panel page-fill" aria-label="選擇檔案">
      <FileInput label={prototype ? "選擇原型匯出的備份（JSON）" : "完整備份檔（JSON）"} placeholder="選擇 JSON 檔案" value={selectedFile} accept="application/json,.json" disabled={busy} onChange={(file) => {
        setSelectedFile(file);
        if (!prototype && file) void uploadBackup(file);
      }} />
      {prototype && <div className="import-actions"><Button type="button" loading={busy} disabled={!selectedFile} onClick={() => selectedFile && void uploadBackup(selectedFile)}>上傳並預覽</Button></div>}
    </section>}

    {!confirmingRestore && errorBanner}
    {errorHint && <p className="import-hint">{errorHint}</p>}

    {job && previewing && prototype && <section className="panel import-panel page-fill" aria-labelledby="prototype-preview-title">
      <h2 id="prototype-preview-title">預覽</h2>
      {job.alreadyImported && <div className="notice-banner" role="status"><p>這份資料先前已經匯入過，不能再匯入一次，以免收支重複。</p></div>}
      <dl className="import-summary">
        <div><dt>收支</dt><dd>{job.preview.transactions.count} 筆</dd></div>
        <div><dt>合計</dt><dd>{money(sourceTotal)}</dd></div>
        <div><dt>固定支出</dt><dd>{plans.filter((plan) => plan.kind === "fixed").length} 項</dd></div>
        <div><dt>分期</dt><dd>{plans.filter((plan) => plan.kind === "installment").length} 項</dd></div>
        <div><dt>預算</dt><dd>{job.preview.budget ? "1 組" : "0 組"}</dd></div>
        <div><dt>無法辨識</dt><dd>{unrecognized.length} 項無法辨識</dd></div>
      </dl>
      {unrecognized.length > 0 && <p className="import-hint">不會匯入：{unrecognized.map((item) => item.location).join("、")}</p>}
      {!job.alreadyImported && <>
        {job.preview.budget && <MonthPickerInput className="import-budget-month" label="共用預算要套用到哪個月份？" aria-label="共用預算要套用到哪個月份" value={choices.budgetMonth ? `${choices.budgetMonth}-01` : null} onChange={(value) => saveChoices({ ...choices, budgetMonth: value?.slice(0, 7) })} {...monthPickerProps} />}
        {plans.map((plan) => {
          const choice = planChoices.find((item) => item.legacyKey === plan.legacyKey);
          const skipped = choice?.include === false;
          const kindLabel = plan.kind === "fixed" ? "固定支出" : "分期";
          return <fieldset className="import-plan" key={`${plan.kind}:${plan.legacyKey}`} aria-label={`${kindLabel}「${plan.name}」`}>
            <legend>{kindLabel}「{plan.name}」</legend>
            {!skipped && <div className="import-plan-fields">
              <MonthPickerInput label={plan.kind === "fixed" ? "從哪個月份開始" : "第 1 期月份"} aria-label={plan.kind === "fixed" ? "從哪個月份開始" : "第 1 期月份"} value={choice?.startMonth ? `${choice.startMonth}-01` : null} onChange={(value) => value && updatePlan(plan.legacyKey, "startMonth", value.slice(0, 7))} {...monthPickerProps} />
              {plan.kind === "installment" && <NumberInput label="已處理期數" aria-label="已處理期數" min={0} step={1} allowDecimal={false} allowNegative={false} hideControls placeholder="例如：3" value={choice?.processedPeriods ?? ""} onChange={(value) => updatePlan(plan.legacyKey, "processedPeriods", Number(value) || 0)} />}
            </div>}
            <Checkbox checked={skipped} onChange={(event) => updatePlan(plan.legacyKey, "include", !event.currentTarget.checked)} label="不匯入這一項" />
          </fieldset>;
        })}
      </>}
      <div className="import-actions">
        <Button type="button" variant="default" disabled={busy} onClick={() => void cancelImport()}>{job.alreadyImported ? "關閉" : "取消"}</Button>
        {!job.alreadyImported && <Button type="button" loading={busy} onClick={() => void confirmImport()}>確認匯入</Button>}
      </div>
    </section>}

    {job && previewing && !prototype && <section className="panel import-panel page-fill" aria-labelledby="restore-preview-title">
      <h2 id="restore-preview-title">還原預覽</h2>
      {replace && <div className="notice-banner" role="status"><p>{replace.message}</p></div>}
      <dl className="import-summary">
        <div><dt>備份收支</dt><dd>{job.preview.transactions.count} 筆</dd></div>
        <div><dt>消費合計（未扣退款）</dt><dd>{money(job.preview.transactions.expenseTotal)}</dd></div>
        <div><dt>收入合計</dt><dd>{money(job.preview.transactions.incomeTotal)}</dd></div>
        <div><dt>將取代的往來</dt><dd>{replace?.debts ?? 0} 筆</dd></div>
        <div><dt>將取代的計畫</dt><dd>{replace?.plans ?? 0} 個</dd></div>
        <div><dt>將取代的預算</dt><dd>{replace?.budgets ?? 0} 個月</dd></div>
      </dl>
      <div className="import-actions">
        <Button type="button" variant="default" disabled={busy} onClick={() => void cancelImport()}>取消</Button>
        <Button type="button" color="brick" disabled={busy} onClick={() => { clearError(); setConfirmingRestore(true); }}>取代並還原</Button>
      </div>
      <Modal opened={confirmingRestore} onClose={() => setConfirmingRestore(false)} title="確定取代整本帳本？">
        <p className="import-modal-text">目前帳本的 {replace?.transactions ?? 0} 筆收支、{replace?.debts ?? 0} 筆往來、{replace?.plans ?? 0} 個計畫與 {replace?.budgets ?? 0} 個月預算都會被備份內容取代，<strong>還原後無法復原</strong>。</p>
        <p className="import-modal-text">還沒備份的話，建議先匯出目前的帳本。</p>
        <Button type="button" variant="light" color="ledger" loading={exporting} onClick={() => void exportBackup()}>先匯出目前的帳本</Button>
        {errorBanner}
        <div className="import-actions import-modal-actions">
          <Button type="button" variant="default" disabled={busy} onClick={() => setConfirmingRestore(false)}>取消</Button>
          <Button type="button" color="brick" loading={busy} onClick={() => void confirmImport()}>確認取代</Button>
        </div>
      </Modal>
    </section>}

    {job?.status === "completed" && report && <section className="panel import-panel page-fill" aria-labelledby="restore-result-title">
      <h2 id="restore-result-title">{prototype ? "匯入完成" : "還原完成"}</h2>
      <p className="import-hint">{report.differences.length > 0 ? prototype ? "來源和正式版有差異，請核對下面的項目。" : `${sourceLabel}和${importedLabel}的內容有差異，請核對下面的項目。` : prototype ? "來源和正式版的筆數與金額一致。" : `${sourceLabel}和${importedLabel}的收支筆數與金額加總一致。`}</p>
      <div className="analysis-table-wrap" tabIndex={0} role="region" aria-label="差異報告">
        <table className="import-report">
          <thead><tr><th scope="col">{prototype ? "項目" : "核對項目"}</th><th scope="col">{sourceLabel}</th><th scope="col">{importedLabel}</th><th scope="col">差異</th></tr></thead>
          <tbody>
            <tr><td>收支筆數</td><td>{report.source.transactionCount.toLocaleString("zh-TW")}</td><td>{report.imported.transactionCount.toLocaleString("zh-TW")}</td><td>{(report.imported.transactionCount - report.source.transactionCount).toLocaleString("zh-TW")}</td></tr>
            <tr><td>{prototype ? "收支金額" : "金額加總（支出＋收入，只用於核對）"}</td><td>{money(report.source.transactionTotal)}</td><td>{money(report.imported.transactionTotal)}</td><td>{signedMoney(report.imported.transactionTotal - report.source.transactionTotal)}</td></tr>
          </tbody>
        </table>
      </div>
      {report.differences.length > 0 && <ul className="import-differences">{report.differences.map((item) => <li key={item.location}>{item.explanation}</li>)}</ul>}
      {prototype && <>
        <p className="import-hint">{report.unrecognized?.length ?? unrecognized.length} 項無法辨識的內容{report.unrecognized?.length ? `：${report.unrecognized.map((item) => item.key).join("、")}` : ""}</p>
        <p className="import-hint">已保留原始備份</p>
      </>}
      <div className="import-actions"><Link className="settings-data-link" href="/overview">回到總覽</Link></div>
    </section>}
  </main>;
}
