"use client";

import { useReadOnly } from "@/features/partners/ui/partner-view";
import { useState } from "react";
import { Button, Modal, Select } from "@mantine/core";
import { api, failureText } from "@/shared/ui/api";
import { PeriodPostForm } from "./period-post-form";
import { money, shortDate, taipeiToday } from "@/shared/ui/format";
import { formatLedgerMonth } from "@/shared/ui/ledger-month";
import { CategoryTile } from "@/shared/ui/category-tile";
import type { Period, PostedPeriod } from "./plan-types";

type ExpenseRecord = { transactionId: string; kind: string; title: string; amount: number; transactionDate: string };

const daysLate = (due: string, today: string) => Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);

export function PeriodRow({ period, onChanged }: { period: Period; onChanged: (message: string, posted?: PostedPeriod) => Promise<void> }) {
  const [panel, setPanel] = useState<"post" | "link" | "skip" | null>(null);
  const readOnly = useReadOnly();
  const [candidates, setCandidates] = useState<ExpenseRecord[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const late = daysLate(period.dueDate, taipeiToday());

  async function openLink() {
    setError("");
    const result = await api<{ items: Array<{ transaction?: ExpenseRecord }> }>("/api/v1/records?recordType=expense");
    if (!result.ok || !result.data) { setError((!result.ok && result.message) || "目前無法讀取支出紀錄，請稍後再試。"); return; }
    const expenses = result.data.items.flatMap((item) => item.transaction?.kind === "expense" ? [item.transaction] : []);
    // 同一個月的排前面，通常要連的就是它。
    const sameMonth = (item: ExpenseRecord) => item.transactionDate.startsWith(period.periodMonth);
    setCandidates([...expenses.filter(sameMonth), ...expenses.filter((item) => !sameMonth(item))]);
    setSelected(null);
    setPanel("link");
  }

  async function send(action: "link" | "skip", body: object | undefined, message: string) {
    setBusy(true);
    setError("");
    const result = await api(`/api/v1/plans/${period.planId}/periods/${period.sequence}/${action}`, { method: "POST", body });
    if (result.ok) {
      setPanel(null);
      await onChanged(message);
    } else setError(failureText(result, "目前無法處理這一期，請稍後再試。"));
    setBusy(false);
  }

  return <article className="plan-period-row" data-period-month={period.periodMonth}>
    <div className="plan-row-main">
      <CategoryTile names={[period.planName, period.planKind === "installment" ? "分期" : "固定"]} />
      <strong>{period.planName}</strong>
      <small>{period.planKind === "installment" ? `分期第 ${period.sequence} 期` : "固定支出"}・{shortDate(period.dueDate)}・待處理{late > 0 && <span className="plan-overdue">・已逾期 {late} 天</span>}</small>
    </div>
    <strong className="plan-row-amount">{money(period.plannedAmount)}</strong>
    {!readOnly && !panel && <div className="plan-period-actions">
      <Button type="button" variant="light" color="ledger" onClick={() => { setError(""); setPanel("post"); }}>記下本次</Button>
      <Button type="button" variant="subtle" color="gray" onClick={() => void openLink()}>連結既有支出</Button>
      <Button type="button" variant="subtle" color="gray" onClick={() => { setError(""); setPanel("skip"); }}>略過</Button>
    </div>}
    {panel === "post" && <PeriodPostForm<{ period?: PostedPeriod }> period={period} onCancel={() => setPanel(null)} onPosted={(message, result) => void onChanged(message, result.period)} />}
    {panel === "link" && <div className="period-link-picker">
      <Select label="選擇要連結的支出" searchable value={selected} onChange={setSelected} placeholder="選擇支出" nothingFoundMessage="找不到符合的支出" data={candidates.map((item) => ({ value: item.transactionId, label: `${shortDate(item.transactionDate)}・${item.title}・${money(item.amount)}` }))} />
      {candidates.length === 0 && <small>目前沒有可連結的支出。</small>}
      <div className="plan-form-actions">
        <Button type="button" variant="default" onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" loading={busy} disabled={!selected} onClick={() => void send("link", { transactionId: selected }, `已把既有支出連到「${period.planName}」這一期，沒有新增支出。`)}>確認連結</Button>
      </div>
    </div>}
    {error && panel !== "skip" && <p className="form-error plan-row-error" role="alert">{error}</p>}
    <Modal opened={panel === "skip"} onClose={() => setPanel(null)} title="略過這一期？">
      <p className="plan-modal-text">「{period.planName}」{formatLedgerMonth(period.periodMonth)}這一期不會新增支出，也不會再出現在待處理。</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="plan-modal-actions">
        <Button type="button" variant="default" onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" loading={busy} onClick={() => void send("skip", undefined, `已略過「${period.planName}」這一期，沒有新增支出。`)}>確認略過</Button>
      </div>
    </Modal>
  </article>;
}
