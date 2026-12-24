"use client";

import { useReadOnly } from "@/features/partners/ui/partner-view";
import { useEffect, useState } from "react";
import { Ellipsis, Trash2 } from "lucide-react";
import { ActionIcon, Button, Input, Menu, Modal, Radio } from "@mantine/core";
import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import { AmountInput } from "@/shared/ui/amount-input";
import { amountRule } from "@/shared/ui/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/shared/ui/form-number-field";
import { DatePicker } from "@mantine/dates";
import { api, failureText, type ApiOptions } from "@/shared/ui/api";
import { money, shortDate, taipeiToday } from "@/shared/ui/format";
import { formatLedgerMonth } from "@/shared/ui/ledger-month";
import { categoryPath } from "@/shared/ui/categories";
import { CategoryTile } from "@/shared/ui/category-tile";
import { daysText } from "./day-of-month-grid";
import type { Period, Plan } from "./plan-types";

/** 一個月只有一期時用月份稱呼那一期，多天或指定日期時用日期。 */
const periodLabel = (plan: Plan, period: Period) => plan.schedule === "monthly" && (plan.daysOfMonth?.length ?? 1) <= 1 ? formatLedgerMonth(period.periodMonth) : shortDate(period.dueDate);

/** 調整金額（@mantine/form）：每次打開都重新掛載，初始值是下一期的預計金額。送出、忙碌與錯誤由所在的列處理。 */
function PlanAmountForm({ plan, nextPeriod, busy, onSave, onCancel }: {
  plan: Plan;
  nextPeriod: Period;
  busy: boolean;
  onSave: (newAmount: number, scope: "this_period" | "future") => Promise<void>;
  onCancel: () => void;
}) {
  const form = useLedgerForm({
    initialValues: { amount: nextPeriod.plannedAmount as number | string, scope: "future" as "this_period" | "future" },
    validate: { amount: ruleValidator(amountRule(1)) },
  });
  return <form className="plan-amount-form" aria-label={`調整「${plan.name}」的金額`} noValidate onSubmit={form.onSubmit((values) => onSave(ruleValue(amountRule(1), values.amount), values.scope), () => form.getInputNode("amount")?.focus())}>
    <AmountInput label="新的金額" key={form.key("amount")} {...numberFieldProps(form, "amount")} />
    {plan.kind === "installment"
      ? <p className="action-row-hint">只改 {formatLedgerMonth(nextPeriod.periodMonth)}，差額由最後一期吸收，總額不變。</p>
      : <Radio.Group label="套用範圍" key={form.key("scope")} {...form.getInputProps("scope")}><div className="plan-scope-options"><Radio value="future" label={`${periodLabel(plan, nextPeriod)}和之後都改`} /><Radio value="this_period" label={`只改 ${periodLabel(plan, nextPeriod)}`} /></div></Radio.Group>}
    <div className="plan-form-actions">
      <Button type="button" variant="default" onClick={onCancel}>取消</Button>
      <Button type="submit" loading={busy}>儲存</Button>
    </div>
  </form>;
}

/** 調整指定日期：月曆上標出目前的日期，已處理的日期不能取消；送出時只送差異。 */
function PlanDatesForm({ plan, busy, onSave, onCancel }: {
  plan: Plan;
  busy: boolean;
  onSave: (body: { add: string[]; remove: string[] }) => Promise<void>;
  onCancel: () => void;
}) {
  const [periods, setPeriods] = useState<Array<{ dueDate: string; status: string }> | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<{ periods: Array<{ dueDate: string; status: string }> }>(`/api/v1/plans/${plan.planId}`).then((result) => {
      if (!active) return;
      if (!result.ok || !result.data) { setError("目前無法讀取日期，請稍後再試。"); return; }
      setPeriods(result.data.periods);
      setSelected(result.data.periods.map((period) => period.dueDate));
    });
    return () => { active = false; };
  }, [plan.planId]);
  const processed = new Set((periods ?? []).filter((period) => period.status !== "pending").map((period) => period.dueDate));
  const existing = new Set((periods ?? []).map((period) => period.dueDate));
  // 已處理的日期一定留著，月曆上點了也取消不掉。
  const value = [...new Set([...selected, ...processed])];
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!value.length) { setError("請至少選一個扣款日期"); return; }
    void onSave({ add: value.filter((date) => !existing.has(date)).sort(), remove: [...existing].filter((date) => !value.includes(date)).sort() });
  }
  return <form className="plan-dates-form" aria-label={`調整「${plan.name}」的日期`} noValidate onSubmit={submit}>
    <Input.Wrapper className="plan-schedule-field" label="扣款日期" error={error || undefined}>
      {periods && <DatePicker type="multiple" value={value} onChange={(dates) => { setError(""); setSelected(dates); }} defaultDate={value.filter((date) => !processed.has(date)).sort()[0] ?? taipeiToday()} getDayProps={(date) => processed.has(date) ? { disabled: true, "data-processed": true, "data-date": date } : { "data-date": date }} ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} />}
    </Input.Wrapper>
    <p className="plan-create-note">已記下或略過的日期不能取消。{value.length} 次{plan.plannedAmount ? `，共 ${money(value.length * plan.plannedAmount)}` : ""}</p>
    <div className="plan-form-actions">
      <Button type="button" variant="default" onClick={onCancel}>取消</Button>
      <Button type="submit" loading={busy} disabled={!periods}>儲存</Button>
    </div>
  </form>;
}

export function PlanRow({ plan, nextPeriod, month, onChanged }: { plan: Plan; nextPeriod?: Period; month: string; onChanged: (message: string) => Promise<void> }) {
  const [panel, setPanel] = useState<"amount" | "dates" | "end" | "delete" | null>(null);
  const readOnly = useReadOnly();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const installment = plan.kind === "installment";
  const progress = plan.progress;

  async function send(path: string, options: ApiOptions, message: string) {
    setBusy(true);
    setError("");
    const result = await api(`/api/v1/plans/${plan.planId}${path}`, { ...options, version: plan.version });
    if (result.ok) {
      setPanel(null);
      await onChanged(message);
    } else {
      setError(failureText(result, "目前無法更新計畫，請稍後再試。"));
      if (result.status === 409) await onChanged("");
    }
    setBusy(false);
  }
  const changeStatus = (targetStatus: "active" | "paused" | "ended", message: string) =>
    send("/status", { method: "POST", body: { targetStatus, effectiveMonth: month } }, message);

  function saveAmount(newAmount: number, scope: "this_period" | "future") {
    if (!nextPeriod || busy) return Promise.resolve();
    return send("/amount", { method: "POST", body: { scope: installment ? "this_period" : scope, sequence: nextPeriod.sequence, newAmount } }, `已調整「${plan.name}」的金額。`);
  }

  return <article className={`plan-row${plan.status === "active" ? "" : " plan-row-inactive"}`}>
    <div className="plan-row-main">
      <CategoryTile names={[plan.name, plan.category?.name, installment ? "分期" : "固定"]} />
      <strong>{plan.name}{plan.status !== "active" && <span className="plan-status">{plan.status === "paused" ? "暫停中" : "已結束"}</span>}</strong>
      <small>{installment ? "分期" : "固定支出"}・{categoryPath(plan.category)}・{plan.schedule === "dates"
        ? nextPeriod ? `下次 ${shortDate(nextPeriod.dueDate)}` : "沒有之後的日期"
        : <>每月 {daysText(plan.daysOfMonth ?? [])}・{formatLedgerMonth(plan.startMonth)}{plan.endMonth ? `至 ${formatLedgerMonth(plan.endMonth)}` : "起"}</>}</small>
      {installment && progress && <>
        <div className="plan-progress" aria-hidden="true"><i style={{ width: `${(progress.processedPeriods / Math.max(plan.totalPeriods ?? 1, 1)) * 100}%` }} /></div>
        <small>已處理 {progress.processedPeriods}／{plan.totalPeriods}、剩餘 {progress.remainingPeriods} 期、預計剩餘 {money(progress.expectedRemainingAmount)}</small>
      </>}
    </div>
    <div className="plan-row-side">
      <strong className="plan-row-amount">{installment ? money(plan.totalAmount ?? 0) : `${money(plan.plannedAmount ?? 0)} / ${plan.schedule === "monthly" && (plan.daysOfMonth?.length ?? 1) <= 1 ? "月" : "次"}`}</strong>
      {!readOnly && <Menu position="bottom-end" withinPortal>
        <Menu.Target><ActionIcon variant="subtle" color="gray" size={36} aria-label={`管理「${plan.name}」`}><Ellipsis size={18} strokeWidth={1.8} aria-hidden="true" /></ActionIcon></Menu.Target>
        <Menu.Dropdown>
          {plan.status !== "ended" && <Menu.Item disabled={!nextPeriod} onClick={() => { setError(""); setPanel("amount"); }}>調整金額</Menu.Item>}
          {plan.schedule === "dates" && plan.status !== "ended" && <Menu.Item onClick={() => { setError(""); setPanel("dates"); }}>調整日期</Menu.Item>}
          {plan.status === "active" && <Menu.Item onClick={() => void changeStatus("paused", `「${plan.name}」已暫停。`)}>暫停</Menu.Item>}
          {plan.status === "paused" && <Menu.Item onClick={() => void changeStatus("active", `「${plan.name}」已恢復。`)}>恢復</Menu.Item>}
          {plan.status !== "ended" && <Menu.Item onClick={() => { setError(""); setPanel("end"); }}>結束計畫</Menu.Item>}
          <Menu.Item c="var(--color-error)" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} onClick={() => { setError(""); setPanel("delete"); }}>刪除計畫</Menu.Item>
        </Menu.Dropdown>
      </Menu>}
    </div>
    {panel === "dates" && <PlanDatesForm plan={plan} busy={busy} onSave={(body) => send("/dates", { method: "POST", body }, `已調整「${plan.name}」的日期。`)} onCancel={() => setPanel(null)} />}
    {plan.schedule === "dates" && !nextPeriod && !readOnly && plan.status !== "ended" && panel !== "dates" && <Button className="plan-row-extra" type="button" variant="light" color="ledger" size="compact-sm" onClick={() => { setError(""); setPanel("dates"); }}>調整日期</Button>}
    {panel === "amount" && nextPeriod && <PlanAmountForm plan={plan} nextPeriod={nextPeriod} busy={busy} onSave={saveAmount} onCancel={() => setPanel(null)} />}
    {error && panel !== "end" && panel !== "delete" && <p className="form-error plan-row-error" role="alert">{error}</p>}
    <Modal opened={panel === "end" || panel === "delete"} onClose={() => setPanel(null)} title={panel === "end" ? "結束這個計畫？" : "刪除這個計畫？"}>
      <p className="plan-modal-text">{panel === "end" ? `「${plan.name}」之後不會再產生待處理的期，已入帳的支出會保留。結束後不能恢復。` : `「${plan.name}」會被刪除，過去已入帳的支出會保留。`}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="plan-modal-actions">
        <Button type="button" variant="default" onClick={() => setPanel(null)}>取消</Button>
        {panel === "end"
          ? <Button type="button" loading={busy} onClick={() => void changeStatus("ended", `「${plan.name}」已結束。`)}>確認結束</Button>
          : <Button type="button" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} loading={busy} onClick={() => void send("", { method: "DELETE" }, `「${plan.name}」已刪除，已入帳的支出保留。`)}>確認刪除</Button>}
      </div>
    </Modal>
  </article>;
}
