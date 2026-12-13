"use client";

import { useReadOnly } from "@/components/partner-view";
import { useEffect, useRef, useState } from "react";
import { Button, Skeleton, Stack } from "@mantine/core";
import { LedgerEmpty } from "@/components/ledger-empty";
import type { Schemas } from "@/contracts";
import { RecordRow, recordKey } from "@/components/record-row";
import { RecordsPager } from "@/components/records-pager";

// 日合計由月份摘要提供；這裡只載入選中日期的分頁，避免把整月明細塞進月曆。
export function RecordsDayList({ filterKey, selected, onAddEntry, onLoaded }: {
  filterKey: string; selected: string; onAddEntry: (date: string) => void;
  /** 載入完成時回報當天筆數（月曆用來決定要不要顯示「在這天記一筆」）。 */
  onLoaded?: (count: number) => void;
}) {
  const loadedRef = useRef(onLoaded);
  useEffect(() => { loadedRef.current = onLoaded; });
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<Schemas["RecordsPage"] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [retry, setRetry] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const shouldScroll = useRef(false);
  const readOnly = useReadOnly();
  const params = new URLSearchParams(filterKey);
  params.delete("month");
  params.set("from", selected); params.set("to", selected);
  if (cursors[page]) params.set("cursor", cursors[page]!);
  const key = params.toString();
  const [dataKey, setDataKey] = useState("");
  const current = dataKey === key ? data : null;

  useEffect(() => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return;
      setBusy(true); setError("");
      try {
        const response = await fetch(`/api/v1/records?${key}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const result = await response.json() as Schemas["RecordsPage"];
        if (controller.signal.aborted) return;
        setData(result); setDataKey(key); loadedRef.current?.(result.count);
        if (shouldScroll.current) { ref.current?.scrollIntoView({ block: "start" }); shouldScroll.current = false; }
      } catch {
        if (!controller.signal.aborted || timedOut) setError(timedOut ? "讀取當天紀錄逾時，請重試。" : "目前無法載入當天紀錄，請重試。");
      } finally {
        if (!controller.signal.aborted || timedOut) setBusy(false);
        window.clearTimeout(timer);
      }
    });
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key, retry]);

  const navigate = (next: number) => { shouldScroll.current = true; setPage(next); };
  return <div ref={ref} className="records-day-list">
    {error && <div className="notice-banner" role="alert"><p>{error}</p><Button variant="default" onClick={() => setRetry((value) => value + 1)}>重試當天紀錄</Button></div>}
    {!current ? !error && <Stack role="status" aria-label="正在載入當天紀錄"><Skeleton height={56} /><Skeleton height={56} /></Stack>
      : current.items.length ? <div className="record-list">{current.items.map((item) => <RecordRow key={recordKey(item)} item={item} />)}</div>
      : current.count > 0 && page > 0 ? <p>此頁已沒有紀錄，請回第一頁查看。</p>
      : <LedgerEmpty className="calendar-empty" order={3} title="這天沒有紀錄" actions={!readOnly && <Button variant="light" onClick={() => onAddEntry(selected)}>記一筆</Button>} />}
    <RecordsPager label="當天紀錄分頁" page={page} count={data?.count ?? 0} hasNext={Boolean(current?.nextCursor)} busy={busy || (!current && !error)} onPrevious={() => navigate(page - 1)} onNext={() => { if (current?.nextCursor) { setCursors((values) => [...values.slice(0, page + 1), current.nextCursor]); navigate(page + 1); } }} onFirst={() => navigate(0)} />
  </div>;
}
