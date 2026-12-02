"use client";

import { useReadOnly } from "@/components/partner-view";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Ellipsis, Trash2 } from "lucide-react";
import { ActionIcon, Button, Checkbox, Input, Menu, Modal, Radio, SegmentedControl, Select, TextInput } from "@mantine/core";
import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { LedgerEmpty } from "@/components/ledger-empty";
import { AmountInput } from "@/components/amount-input";
import { amountRule, wholeNumberRule } from "@/components/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/components/form-number-field";
import { checkWholeNumber } from "@/lib/amount-input";
import { DatePicker, MonthPickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { PeriodPostForm } from "@/components/period-post-form";
import { MonthSwitcher } from "@/components/month-switcher";
import { distributeInstallmentAmount } from "@/domain/installment-financials";
import { ntd, plainAmount, shortDate, taipeiToday } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { formatLedgerMonth } from "@/lib/ledger-month";
import { paymentMethodHint, paymentMethodOptions, paymentSourceHint, suggestedPaymentMethod } from "@/lib/payment-methods";
import { categoryPath } from "@/lib/categories";
import { detailHref } from "@/lib/detail-return";
import { CategoryTiles } from "@/components/category-tiles";
import { CategoryTile } from "@/components/category-tile";
import { InfoTip } from "@/components/info-tip";
import { DayOfMonthGrid, daysText } from "@/components/day-of-month-grid";

type Category = Schemas["Category"];
type PaymentSource = Schemas["PaymentSource"];
type Period = Schemas["PlanPeriodItem"];
type Plan = Schemas["Plan"];
type Board = Schemas["PlansBoard"];
type PostedPeriod = Period & { postingMethod: string | null; transactionId: string | null; transactionAmount: number | null };
type ExpenseRecord = { transactionId: string; kind: string; title: string; amount: number; transactionDate: string };
type Commitment = Schemas["MonthlyCommitment"];
type ForecastMonth = Schemas["CommitmentForecastMonth"];

const CONNECTION_FAILED = "連線失敗，這次沒有存到。請再試一次。";
const monthPickerProps = { valueFormat: "YYYY年M月", defaultLevel: "year", maxLevel: "year", monthsListFormat: "M月", yearLabelFormat: "YYYY年", ariaLabels: { nextYear: "下一年", previousYear: "上一年" } } as const;
const daysLate = (due: string, today: string) => Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);

function PeriodRow({ period, onChanged }: { period: Period; onChanged: (message: string, posted?: PostedPeriod) => Promise<void> }) {
  const [panel, setPanel] = useState<"post" | "link" | "skip" | null>(null);
  const readOnly = useReadOnly();
  const [candidates, setCandidates] = useState<ExpenseRecord[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const late = daysLate(period.dueDate, taipeiToday());

  async function openLink() {
    setError("");
    const response = await fetch("/api/v1/records?recordType=expense", { cache: "no-store" }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (!response?.ok || !Array.isArray(result?.items)) { setError(result?.error?.message ?? "目前無法讀取支出紀錄，請稍後再試。"); return; }
    const expenses = (result.items as Array<{ transaction?: ExpenseRecord }>).flatMap((item) => item.transaction?.kind === "expense" ? [item.transaction] : []);
    // 同一個月的排前面，通常要連的就是它。
    const sameMonth = (item: ExpenseRecord) => item.transactionDate.startsWith(period.periodMonth);
    setCandidates([...expenses.filter(sameMonth), ...expenses.filter((item) => !sameMonth(item))]);
    setSelected(null);
    setPanel("link");
  }

  async function send(action: "link" | "skip", init: RequestInit, message: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/plans/${period.planId}/periods/${period.sequence}/${action}`, { method: "POST", ...init }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      const result = await response.json().catch(() => null);
      if (!response.ok) { setError(result?.error?.message ?? "目前無法處理這一期，請稍後再試。"); return; }
      setPanel(null);
      await onChanged(message);
    } finally {
      setBusy(false);
    }
  }

  return <article className="plan-period-row" data-period-month={period.periodMonth}>
    <div className="plan-row-main">
      <CategoryTile names={[period.planName, period.planKind === "installment" ? "分期" : "固定"]} />
      <strong>{period.planName}</strong>
      <small>{period.planKind === "installment" ? `分期第 ${period.sequence} 期` : "固定支出"}・{shortDate(period.dueDate)}・待處理{late > 0 && <span className="plan-overdue">・已逾期 {late} 天</span>}</small>
    </div>
    <strong className="plan-row-amount">{ntd(period.plannedAmount)}</strong>
    {!readOnly && !panel && <div className="plan-period-actions">
      <Button type="button" variant="light" color="ledger" onClick={() => { setError(""); setPanel("post"); }}>記下本次</Button>
      <Button type="button" variant="subtle" color="gray" onClick={() => void openLink()}>連結既有支出</Button>
      <Button type="button" variant="subtle" color="gray" onClick={() => { setError(""); setPanel("skip"); }}>略過</Button>
    </div>}
    {panel === "post" && <PeriodPostForm<{ period?: PostedPeriod }> period={period} onCancel={() => setPanel(null)} onPosted={(message, result) => void onChanged(message, result.period)} />}
    {panel === "link" && <div className="period-link-picker">
      <Select label="選擇要連結的支出" searchable value={selected} onChange={setSelected} placeholder="選擇支出" nothingFoundMessage="找不到符合的支出" data={candidates.map((item) => ({ value: item.transactionId, label: `${shortDate(item.transactionDate)}・${item.title}・${ntd(item.amount)}` }))} />
      {candidates.length === 0 && <small>目前沒有可連結的支出。</small>}
      <div className="plan-form-actions">
        <Button type="button" variant="default" onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" loading={busy} disabled={!selected} onClick={() => void send("link", { headers: { "content-type": "application/json" }, body: JSON.stringify({ transactionId: selected }) }, `已把既有支出連到「${period.planName}」這一期，沒有新增支出。`)}>確認連結</Button>
      </div>
    </div>}
    {error && panel !== "skip" && <p className="form-error plan-row-error" role="alert">{error}</p>}
    <Modal opened={panel === "skip"} onClose={() => setPanel(null)} title="略過這一期？">
      <p className="plan-modal-text">「{period.planName}」{formatLedgerMonth(period.periodMonth)}這一期不會新增支出，也不會再出現在待處理。</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="plan-modal-actions">
        <Button type="button" variant="default" onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" loading={busy} onClick={() => void send("skip", {}, `已略過「${period.planName}」這一期，沒有新增支出。`)}>確認略過</Button>
      </div>
    </Modal>
  </article>;
}

/** 每月固定要付：這個月被固定與分期綁住的錢，記下後只從還要付移到已付，合計不變。 */
function CommitmentSummary({ commitment, monthWord }: { commitment: Commitment; monthWord: string }) {
  const paidPercent = commitment.total > 0 ? Math.round((commitment.paid / commitment.total) * 100) : 0;
  return <section className="panel plan-commitment" aria-label="每月固定要付">
    <div className="plan-commitment-label"><span className="budget-figure-label">每月固定要付</span><InfoTip label="每月固定要付怎麼算">這個月所有固定支出與分期的金額，記下了沒有都算。略過的期、暫停中的計畫不算。記下後才算進已花。</InfoTip></div>
    <strong className="plan-figure-value">{plainAmount(commitment.total)}</strong>
    <p className="plan-commitment-split">固定 {plainAmount(commitment.fixed)}・分期 {plainAmount(commitment.installment)}</p>
    <div className="plan-commitment-bar" role="progressbar" aria-label={`${monthWord}已付比例`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={paidPercent} aria-valuetext={`已付 ${plainAmount(commitment.paid)}，還要付 ${plainAmount(commitment.remaining)}`}><i style={{ width: `${paidPercent}%` }} /></div>
    <div className="plan-commitment-legend">
      <span><i className="plan-dot-paid" aria-hidden="true" />已付 <strong>{plainAmount(commitment.paid)}</strong></span>
      <span><i className="plan-dot-remaining" aria-hidden="true" />還要付 <strong>{plainAmount(commitment.remaining)}</strong></span>
    </div>
    {commitment.pausedPlanCount > 0 && <p className="plan-commitment-note">另有 {commitment.pausedPlanCount} 個暫停中</p>}
  </section>;
}

/** 接下來 6 個月：長條依合計比例；分期付完後的第一個月畫出少掉的那段並標出名稱。 */
function CommitmentForecast({ forecast, month }: { forecast: ForecastMonth[]; month: string }) {
  const max = Math.max(1, ...forecast.map((item) => item.total + item.finishedInstallments.reduce((sum, plan) => sum + plan.amount, 0)));
  return <section className="panel plan-forecast" aria-labelledby="plan-forecast-title">
    <div className="plan-panel-heading"><h2 id="plan-forecast-title">接下來 6 個月</h2></div>
    <ul className="plan-forecast-list" aria-label="接下來 6 個月">
      {forecast.map((item) => {
        const freed = item.finishedInstallments.reduce((sum, plan) => sum + plan.amount, 0);
        const tags = item.finishedInstallments.map((plan) => `${plan.planName}付完，少 ${plainAmount(plan.amount)}`);
        return <li key={item.month} className={item.month === month ? "is-current" : undefined} aria-label={[`${formatLedgerMonth(item.month)} ${plainAmount(item.total)}`, ...tags].join("，")}>
          <span className="plan-forecast-month" aria-hidden="true">{Number(item.month.slice(5))} 月</span>
          <span className="plan-forecast-track" aria-hidden="true">
            <i style={{ width: `${(item.total / max) * 100}%` }} />
            {freed > 0 && <b style={{ width: `${(freed / max) * 100}%` }} />}
          </span>
          <strong className="plan-forecast-amount" aria-hidden="true">{plainAmount(item.total)}</strong>
          {tags.map((tag) => <span key={tag} className="plan-forecast-tag" aria-hidden="true">{tag}</span>)}
        </li>;
      })}
    </ul>
  </section>;
}

/** 調整金額（@mantine/form）：每次打開都重新掛載，初始值是下一期的預計金額。送出、忙碌與錯誤由所在的列處理。 */
/** 一個月只有一期時用月份稱呼那一期，多天或指定日期時用日期。 */
const periodLabel = (plan: Plan, period: Period) => plan.schedule === "monthly" && (plan.daysOfMonth?.length ?? 1) <= 1 ? formatLedgerMonth(period.periodMonth) : shortDate(period.dueDate);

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
    void fetch(`/api/v1/plans/${plan.planId}`, { cache: "no-store" }).catch(() => null).then(async (response) => {
      const result = response?.ok ? await response.json() as { periods: Array<{ dueDate: string; status: string }> } : null;
      if (!active) return;
      if (!result) { setError("目前無法讀取日期，請稍後再試。"); return; }
      setPeriods(result.periods);
      setSelected(result.periods.map((period) => period.dueDate));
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
    <p className="plan-create-note">已記下或略過的日期不能取消。{value.length} 次{plan.plannedAmount ? `，共 ${plainAmount(value.length * plan.plannedAmount)}` : ""}</p>
    <div className="plan-form-actions">
      <Button type="button" variant="default" onClick={onCancel}>取消</Button>
      <Button type="submit" loading={busy} disabled={!periods}>儲存</Button>
    </div>
  </form>;
}

function PlanRow({ plan, nextPeriod, month, onChanged }: { plan: Plan; nextPeriod?: Period; month: string; onChanged: (message: string) => Promise<void> }) {
  const [panel, setPanel] = useState<"amount" | "dates" | "end" | "delete" | null>(null);
  const readOnly = useReadOnly();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const installment = plan.kind === "installment";
  const progress = plan.progress;

  async function send(path: string, init: RequestInit, message: string) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/plans/${plan.planId}${path}`, { ...init, headers: { ...init.headers, "if-match": String(plan.version) } }).catch(() => null);
      if (!response) { setError(CONNECTION_FAILED); return; }
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(result?.error?.message ?? "目前無法更新計畫，請稍後再試。");
        if (response.status === 409) await onChanged("");
        return;
      }
      setPanel(null);
      await onChanged(message);
    } finally {
      setBusy(false);
    }
  }
  const json = { "content-type": "application/json" };
  const changeStatus = (targetStatus: "active" | "paused" | "ended", message: string) =>
    send("/status", { method: "POST", headers: json, body: JSON.stringify({ targetStatus, effectiveMonth: month }) }, message);

  function saveAmount(newAmount: number, scope: "this_period" | "future") {
    if (!nextPeriod || busy) return Promise.resolve();
    return send("/amount", { method: "POST", headers: json, body: JSON.stringify({ scope: installment ? "this_period" : scope, sequence: nextPeriod.sequence, newAmount }) }, `已調整「${plan.name}」的金額。`);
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
        <small>已處理 {progress.processedPeriods}／{plan.totalPeriods}、剩餘 {progress.remainingPeriods} 期、預計剩餘 {ntd(progress.expectedRemainingAmount)}</small>
      </>}
    </div>
    <div className="plan-row-side">
      <strong className="plan-row-amount">{installment ? ntd(plan.totalAmount ?? 0) : `${ntd(plan.plannedAmount ?? 0)} / ${plan.schedule === "monthly" && (plan.daysOfMonth?.length ?? 1) <= 1 ? "月" : "次"}`}</strong>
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
    {panel === "dates" && <PlanDatesForm plan={plan} busy={busy} onSave={(body) => send("/dates", { method: "POST", headers: json, body: JSON.stringify(body) }, `已調整「${plan.name}」的日期。`)} onCancel={() => setPanel(null)} />}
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

function CreatePlanForm({ kind, categories, sources, methodOrder, onCancel, onCreated }: {
  kind: "fixed" | "installment";
  categories: Category[];
  sources: PaymentSource[];
  methodOrder: string[];
  onCancel: () => void;
  onCreated: (message: string) => Promise<void>;
}) {
  const installment = kind === "installment";
  const saveKey = useIdempotencyKey();
  const [error, setError] = useState("");
  // 手動選過付款方式後，換來源不覆蓋；沒選過就跟著來源類型（信用卡→信用卡）。
  const [methodChoice, setMethodChoice] = useState<string | null>(null);
  // 扣款日、期數超出範圍時顯示錯誤，不再被夾到邊界（例如 35 日變成 31 日）。數字欄位保留原文，送出時才轉成數字。
  const form = useLedgerForm({
    initialValues: {
      name: "",
      plannedAmount: "" as number | string,
      totalAmount: "" as number | string,
      totalPeriods: "" as number | string,
      categoryId: null as string | null,
      sourceId: null as string | null,
      schedule: "monthly" as "monthly" | "dates",
      days: [] as number[],
      dates: [] as string[],
      startMonth: `${taipeiToday().slice(0, 7)}-01`,
      endMonth: null as string | null,
      processed: 0 as number | string,
      backfill: "" as "" | "mark" | "backfill",
      active: true,
    },
    validate: {
      name: (value) => isNotEmpty("請輸入名稱。")(value.trim()),
      plannedAmount: (value) => installment ? null : ruleValidator(amountRule(1))(value),
      totalAmount: (value) => installment ? ruleValidator(amountRule(1))(value) : null,
      totalPeriods: (value) => installment ? ruleValidator(wholeNumberRule(1, 360, "總期數"))(value) : null,
      categoryId: isNotEmpty("請選擇分類。"),
      sourceId: isNotEmpty("請選擇付款來源。"),
      days: (value, values) => (installment || values.schedule === "monthly") && !value.length ? "請至少選一個扣款日期" : null,
      dates: (value, values) => !installment && values.schedule === "dates" && !value.length ? "請至少選一個扣款日期" : null,
      processed: (value) => installment ? ruleValidator(wholeNumberRule(0, 360, "已付期數"))(value) : null,
      backfill: (value, values) => {
        const processed = checkWholeNumber(values.processed, { min: 0, max: 360, label: "已付期數" });
        return installment && processed.ok && processed.value > 0 && !value ? "請選擇是否補建歷史交易" : null;
      },
    },
  });
  const fieldsInOrder = ["name", ...(installment ? ["totalAmount", "totalPeriods"] : ["plannedAmount"]), "categoryId", "sourceId", "days", "dates", ...(installment ? ["processed", "backfill"] : [])];
  // 分類是圖示格子（CategoryTiles），沒有 data-path，從這張表單裡找第一個分類格子。
  function focusFirst(errors: Record<string, unknown>, _values: unknown, event?: React.FormEvent<HTMLFormElement>) {
    const first = fieldsInOrder.find((path) => errors[path]);
    if (first === "categoryId") event?.currentTarget.querySelector<HTMLButtonElement>(".category-tiles-option")?.focus();
    else if (first === "days") event?.currentTarget.querySelector<HTMLButtonElement>(".day-grid-day")?.focus();
    else if (first === "dates") event?.currentTarget.querySelector<HTMLButtonElement>(".mantine-DatePicker-day:not([data-outside])")?.focus();
    else if (first) form.getInputNode(first)?.focus();
  }
  // 改了已付期數，原本對「要不要補建」的選擇就不算數，要重新選。
  const processedField = numberFieldProps(form, "processed");
  const processedProps = { ...processedField, onChange: (value: number | string) => { processedField.onChange(value); form.setFieldValue("backfill", ""); } };

  const categoryId = form.useWatchValue("categoryId");
  const sourceId = form.useWatchValue("sourceId");
  const startMonth = form.useWatchValue("startMonth").slice(0, 7);
  const methodValue = methodChoice ?? suggestedPaymentMethod(sources.find((item) => item.paymentSourceId === sourceId)?.sourceType);
  const processedCheck = checkWholeNumber(form.useWatchValue("processed"), { min: 0, max: 360, label: "已付期數" });
  const processedCount = processedCheck.ok ? processedCheck.value : 0;
  const scheduleChoice = form.useWatchValue("schedule");
  const schedule = installment ? "monthly" : scheduleChoice;
  const days = form.useWatchValue("days");
  const dates = form.useWatchValue("dates");
  const dayValue = days.length ? days.join(",") : null;
  const plannedCheck = checkWholeNumber(form.useWatchValue("plannedAmount"), { min: 1, max: 2_000_000_000, label: "每期預計金額" });
  const [preview, setPreview] = useState<Array<{ month: string; dueDate: string; movedToMonthEnd: boolean }>>([]);

  useEffect(() => {
    if (installment || schedule !== "monthly" || dayValue === null) return;
    let active = true;
    void fetch(`/api/v1/plans/schedule-preview?daysOfMonth=${dayValue}&startMonth=${startMonth}&count=4`).catch(() => null).then(async (response) => {
      const result = response?.ok ? await response.json() as Schemas["SchedulePreview"] : null;
      if (active && result) setPreview(result.dates);
    });
    return () => { active = false; };
  }, [installment, schedule, dayValue, startMonth]);

  const totalCheck = checkWholeNumber(form.useWatchValue("totalAmount"), { min: 1, max: 2_000_000_000, label: "分期總額" });
  const periodsCheck = checkWholeNumber(form.useWatchValue("totalPeriods"), { min: 1, max: 360, label: "總期數" });
  const amounts = installment && totalCheck.ok && periodsCheck.ok && periodsCheck.value <= totalCheck.value ? distributeInstallmentAmount(totalCheck.value, periodsCheck.value) : null;

  async function submit(values: typeof form.values) {
    if (form.submitting) return;
    setError("");
    const common = { name: values.name.trim(), categoryId: values.categoryId!, paymentSourceId: values.sourceId!, paymentMethod: methodValue };
    const startMonth = values.startMonth.slice(0, 7);
    const endpoint = installment ? "/api/v1/plans/installments" : "/api/v1/plans/fixed";
    let backfilled = false;
    let payload: string;
    if (installment) {
      const processedPeriods = ruleValue(wholeNumberRule(0, 360, "已付期數"), values.processed);
      backfilled = processedPeriods > 0 && values.backfill === "backfill";
      payload = JSON.stringify({ ...common, dayOfMonth: values.days[0], startMonth, totalAmount: ruleValue(amountRule(1), values.totalAmount), totalPeriods: ruleValue(wholeNumberRule(1, 360, "總期數"), values.totalPeriods), carryOver: { processedPeriods, backfillTransactions: backfilled } });
    } else {
      const plannedAmount = ruleValue(amountRule(1), values.plannedAmount);
      payload = JSON.stringify(values.schedule === "dates"
        ? { ...common, plannedAmount, dates: [...values.dates].sort(), active: values.active }
        : { ...common, plannedAmount, daysOfMonth: values.days, startMonth, endMonth: values.endMonth?.slice(0, 7) || undefined, active: values.active });
    }
    const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": saveKey.keyFor(endpoint + payload) }, body: payload }).catch(() => null);
    if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok) { setError(result?.error?.message ?? "目前無法建立計畫，請稍後再試。"); return; }
    saveKey.clear();
    await onCreated(`${installment ? "分期" : "固定支出"}計畫已建立${backfilled ? "，並補建了前面的支出。" : "，還沒有新增支出紀錄。"}`);
  }

  return <section className="panel plan-create-panel" role="region" aria-label={installment ? "新增分期" : "新增固定支出"}>
    <h2>{installment ? "新增分期" : "新增固定支出"}</h2>
    <form className="form-stack plan-create-form" noValidate onSubmit={form.onSubmit(submit, focusFirst)}>
      <TextInput className={installment ? "plan-create-wide" : undefined} name="name" label="名稱" withAsterisk maxLength={80} placeholder={installment ? "例如：筆記型電腦" : "例如：影音訂閱"} key={form.key("name")} {...form.getInputProps("name")} />
      {installment
        ? <><AmountInput label="分期總額" key={form.key("totalAmount")} {...numberFieldProps(form, "totalAmount")} /><AmountInput label="總期數" key={form.key("totalPeriods")} {...numberFieldProps(form, "totalPeriods")} /></>
        : <AmountInput name="plannedAmount" label="每期預計金額" key={form.key("plannedAmount")} {...numberFieldProps(form, "plannedAmount")} />}
      {amounts && <p className="plan-create-note">每期 {ntd(amounts[0]!)}{amounts.at(-1) !== amounts[0] ? `，尾差放在最後一期 ${ntd(amounts.at(-1)!)}` : ""}</p>}
      <CategoryTiles name="categoryId" categories={categories} value={categoryId} onChange={(value) => form.setFieldValue("categoryId", value)} error={form.errors.categoryId as string | undefined} />
      <Select name="paymentSourceId" label="付款來源" description={paymentSourceHint} withAsterisk placeholder={sources.length ? "選擇付款來源" : "請先到設定新增"} data={sources.map((item) => ({ value: item.paymentSourceId, label: item.name }))} key={form.key("sourceId")} {...form.getInputProps("sourceId")} />
      <Select name="paymentMethod" label="付款方式" description={paymentMethodHint} allowDeselect={false} value={methodValue} onChange={(value) => { if (value) setMethodChoice(value); }} data={paymentMethodOptions(methodOrder)} />
      {!installment && <SegmentedControl className="plan-create-wide" aria-label="扣款方式" data={[{ value: "monthly", label: "每月幾號" }, { value: "dates", label: "指定日期" }]} key={form.key("schedule")} {...form.getInputProps("schedule")} />}
      {schedule === "monthly"
        ? <>
          <div className="plan-schedule-field">
            <DayOfMonthGrid label="每月扣款日" required multiple={!installment} value={days} onChange={(update) => form.setFieldValue("days", update)} error={form.errors.days as string | undefined} />
            {!installment && days.length > 0 && <p className="plan-create-note">每月 {days.length} 次：{daysText(days)}</p>}
          </div>
          <MonthPickerInput label="開始月份" key={form.key("startMonth")} {...form.getInputProps("startMonth")} {...monthPickerProps} />
          {!installment && <MonthPickerInput className="scheduled-end-month" label="結束月份（選填）" clearable key={form.key("endMonth")} {...form.getInputProps("endMonth")} {...monthPickerProps} />}
        </>
        : <Input.Wrapper className="plan-schedule-field" label="扣款日期" withAsterisk error={form.errors.dates as string | undefined}>
          <DatePicker type="multiple" aria-label="扣款日期" value={dates} onChange={(value) => form.setFieldValue("dates", value)} getDayProps={(date) => ({ "data-date": date })} ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} />
          {dates.length > 0 && <p className="plan-create-note">{dates.length} 次{plannedCheck.ok ? `，共 ${plainAmount(dates.length * plannedCheck.value)}` : ""}</p>}
        </Input.Wrapper>}
      {installment && <>
        <AmountInput label="已付期數" key={form.key("processed")} {...processedProps} />
        {processedCount > 0 && <Radio.Group className="plan-create-wide" label={`已付 ${processedCount} 期，要怎麼處理？`} key={form.key("backfill")} {...form.getInputProps("backfill")}>
          <div className="plan-scope-options"><Radio value="mark" label="不補建，只標記已處理" /><Radio value="backfill" label={`補建前 ${processedCount} 期的支出`} /></div>
        </Radio.Group>}
      </>}
      {!installment && <>
        <Checkbox className="plan-create-wide" name="active" label="啟用計畫" key={form.key("active")} {...form.getInputProps("active", { type: "checkbox" })} />
        {schedule === "monthly" && <div className="plan-create-wide">
          <div className="schedule-preview" aria-label="日期預覽">{preview.length && dayValue ? preview.map((item) => <span key={item.dueDate}>{shortDate(item.dueDate)}{item.movedToMonthEnd ? "（月底）" : ""}</span>) : <span>{dayValue ? "正在計算接下來的扣款日期…" : "在上面點選每月扣款日。"}</span>}</div>
          <p className="plan-create-note">沒有該日的月份會排在當月最後一天</p>
        </div>}
      </>}
      {error && <p className="form-error plan-create-wide" role="alert">{error}</p>}
      <div className="plan-form-actions plan-create-wide">
        <Button type="button" variant="default" onClick={onCancel}>取消</Button>
        <Button type="submit" loading={form.submitting}>儲存</Button>
      </div>
    </form>
  </section>;
}

export function FixedPlanWorkspace() {
  const router = useRouter();
  const readOnly = useReadOnly();
  const [month, setMonth] = useState(() => taipeiToday().slice(0, 7));
  const [board, setBoard] = useState<Board | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [sources, setSources] = useState<PaymentSource[]>([]);
  const [methodOrder, setMethodOrder] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const [posted, setPosted] = useState<PostedPeriod[]>([]);
  const [creating, setCreating] = useState<"fixed" | "installment" | null>(null);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const loadId = ++latestLoad.current;
    const [plansResponse, settingsResponse] = await Promise.all([
      fetch(`/api/v1/plans?month=${month}`, { cache: "no-store" }).catch(() => null),
      fetch("/api/v1/settings", { cache: "no-store" }).catch(() => null),
    ]);
    if (loadId !== latestLoad.current) return;
    if (plansResponse?.status === 401) { router.replace("/sign-in?expired=1"); return; }
    const plans = plansResponse?.ok ? await plansResponse.json().catch(() => null) as Board | null : null;
    if (loadId !== latestLoad.current) return;
    if (!plans) { setLoadFailed(true); return; }
    setLoadFailed(false);
    setBoard(plans);
    if (settingsResponse?.ok) {
      const settings = await settingsResponse.json() as Schemas["Settings"];
      if (loadId !== latestLoad.current) return;
      setCategories(settings.categories.filter((item) => item.kind === "expense" && !item.archived));
      setSources(settings.paymentSources.filter((item) => !item.archived));
      setMethodOrder(settings.paymentMethodOrder);
    }
  }, [month, router]);

  useEffect(() => {
    void Promise.resolve().then(load);
    window.addEventListener("ledger:updated", load);
    return () => window.removeEventListener("ledger:updated", load);
  }, [load]);

  // 切換月份時，新資料回來前不把舊月份的待處理留在新月份底下。
  const current = board?.month === month ? board : null;
  const pending = current?.pendingThisMonth ?? [];
  // 伺服器回傳本月已處理的期；剛入帳、還沒重新載入的也一起列出（以 periodId 去重）。
  const handledHere = [...(current?.handledThisMonth ?? []), ...posted.filter((item) => item.periodMonth === month)]
    .filter((item, index, list) => list.findIndex((other) => other.periodId === item.periodId) === index);
  const monthWord = formatLedgerMonth(month);

  const refreshAfter = useCallback(async (message: string) => {
    if (message) setNotice(message);
    await load();
  }, [load]);

  return <main id="main-content" tabIndex={-1} className="page-wrap scheduled-page">
    <div className="page-heading">
      <div><h1>固定與分期</h1><InfoTip label="固定與分期怎麼算">先排好日期和預計金額；要等入帳後才會算進支出。</InfoTip></div>
      <div className="scheduled-heading-actions">
        {!creating && <><MonthSwitcher value={month} currentMonth={taipeiToday().slice(0, 7)} label="查看月份" onChange={(next) => { if (next) { setNotice(""); setPosted([]); setMonth(next); } }} />{!readOnly && <><Button type="button" variant="light" color="ledger" onClick={() => setCreating("fixed")}>新增固定支出</Button><Button type="button" variant="default" onClick={() => setCreating("installment")}>新增分期</Button></>}</>}
      </div>
    </div>

    {loadFailed && <div className="notice-banner" role="alert"><p>目前無法載入固定與分期。</p><Button type="button" variant="default" onClick={() => { setLoadFailed(false); void load(); }}>重新載入</Button></div>}
    {notice && <p className="form-success plan-notice" role="status">{notice}</p>}

    {creating && <CreatePlanForm key={creating} kind={creating} categories={categories} sources={sources} methodOrder={methodOrder} onCancel={() => setCreating(null)} onCreated={async (message) => { setCreating(null); await refreshAfter(message); }} />}

    {!creating && !current && !loadFailed && <p role="status" className="plan-loading">載入固定與分期中…</p>}

    {!creating && current && current.plans.length === 0 && <section className="panel page-fill"><LedgerEmpty order={2} title="還沒有固定支出或分期" description="例如房租、訂閱或分期付款。建立後，到期時會出現在這裡等你確認。" /></section>}

    {!creating && current && current.plans.length > 0 && <>
      <div className="card-row plan-commitment-row">
        <CommitmentSummary commitment={current.commitment} monthWord={monthWord} />
        <CommitmentForecast forecast={current.forecast} month={month} />
      </div>

      <section className="panel plan-panel page-fill" aria-label="待處理">
        <div className="plan-panel-heading"><h2>{monthWord}待處理</h2></div>
        {pending.length === 0 && handledHere.length === 0
          ? <p className="plan-empty">這個月沒有待處理的固定支出或分期。</p>
          : <div className="plan-list">
            {pending.map((period) => <PeriodRow key={period.periodId} period={period} onChanged={async (message, result) => { if (result) setPosted((items) => [...items, result]); await refreshAfter(message); }} />)}
            {handledHere.map((period) => <article className="plan-period-row" data-period-month={period.periodMonth} key={period.periodId}>
              <div className="plan-row-main"><strong>{period.planName}</strong><small>{shortDate(period.dueDate)}・{period.status === "skipped" ? "已略過" : period.postingMethod === "carried_over" ? "已標記處理" : "已入帳"}</small></div>
              <strong className="plan-row-amount">{ntd(period.transactionAmount ?? period.plannedAmount)}</strong>
              {period.transactionId && <Link className="text-link plan-period-link" href={detailHref(period.transactionId, "/scheduled")}>查看支出</Link>}
            </article>)}
          </div>}
      </section>

      <section className="panel plan-panel" aria-label="所有計畫">
        <div className="plan-panel-heading"><h2>所有計畫</h2><span className="plan-count">{current.plans.length} 個</span></div>
        <div className="plan-list">{current.plans.map((plan) => <PlanRow key={plan.planId} plan={plan} month={month} nextPeriod={[...pending, ...current.upcoming].find((period) => period.planId === plan.planId)} onChanged={refreshAfter} />)}</div>
      </section>
    </>}
  </main>;
}
