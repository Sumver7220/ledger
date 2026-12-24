"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, FileInput, Select, Skeleton, Stack } from "@mantine/core";
import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import type { Schemas } from "@/contracts";
import { api, failureText } from "@/shared/ui/api";
import { FIELD_LABELS, rangeLabel, type PaymentSource, type StatementMapping, type StatementBatch, type BatchSummary } from "./statement-shared";

function batchStatusText(item: BatchSummary) {
  if (item.status === "previewing") return "還沒確認匯入";
  const counts = item.counts as Record<string, number>;
  const remaining = (counts.suspected_match ?? 0) + (counts.pending ?? 0) + (counts.refund_pending ?? 0);
  return remaining > 0 ? `還有 ${remaining} 筆要處理` : "都處理完了";
}

export function ImportHome() {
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
    const [settings, list] = await Promise.all([
      api<Schemas["Settings"]>("/api/v1/settings"),
      api<Schemas["StatementImportList"]>("/api/v1/statement-imports"),
    ]);
    if (!settings.ok || !list.ok || !settings.data || !list.data) { setLoadFailed(true); return; }
    const cards = settings.data.paymentSources.filter((source) => source.sourceType === "credit_card" && !source.archived);
    setSources(cards);
    // 使用者還沒選時才帶入第一張信用卡。
    if (!form.getValues().paymentSourceId && cards[0]) form.setFieldValue("paymentSourceId", cards[0].paymentSourceId);
    setBatches(list.data.items);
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
    const result = await api<StatementBatch>("/api/v1/statement-imports", { method: "POST", body });
    if (result.ok) { router.push(`/reconcile?batch=${encodeURIComponent(result.data!.batchId)}`); return; }
    if (result.code === "STATEMENT_COLUMNS_MISSING" && !unknownColumns) {
      // 銀行的欄位名稱各不相同：認不出來時讓使用者自己對應，而不是直接拒絕。
      const firstLine = (await chosenFile.text()).replace(/^﻿/, "").split(/\r?\n/)[0] ?? "";
      const columns = firstLine.split(/[,;]/).map((column) => column.trim().replace(/^"|"$/g, "")).filter(Boolean);
      if (columns.length >= 3) {
        setUnknownColumns(columns);
        setError("認不出這份帳單的欄位名稱，請選擇日期、金額和摘要各是哪一欄。");
        return;
      }
    }
    setError(failureText(result, "目前無法上傳帳單，請稍後再試。"));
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
