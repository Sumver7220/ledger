"use client";

import { useReadOnly } from "@/components/partner-view";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, SegmentedControl, Skeleton, Stack } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import type { Schemas } from "@/contracts";
import { ntd, signedNtd } from "@/lib/format";
import { formatLedgerMonth } from "@/lib/ledger-month";
import { analysisHref, type MonthAnalysis, type SpendingBy, type SpendingSort } from "@/lib/analysis-url";
import { sortSpendingGroups, VISIBLE_ROWS } from "@/lib/spending-sort";
import { CategoryTile } from "@/components/category-tile";

type Spending = Schemas["MonthlySpending"];
type Group = Schemas["SpendingGroup"];
type Filter = Schemas["SpendingFilter"];
type Comparison = NonNullable<Spending["comparison"]>;

// ── 資料讀取 ───────────────────────────────────────────────────────────

type SpendingResult = { key: string; data?: Spending; error?: "load" | "range" };

/**
 * 讀取 GET /analysis/month。month 為 null 時由伺服器決定本月；回應後畫面會補上明確月份（不再重抓同一份資料）。
 * 以請求鍵比對：切月時舊回應被丟棄，新資料回來前 data 為 null（畫面顯示骨架，不留舊月份數字）。
 */
export function useMonthlySpending(month: string | null, enabled: boolean, groups?: "category") {
  const key = month ?? "";
  const [result, setResult] = useState<SpendingResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  // 由伺服器決定的本月補進網址後，同一份回應就是該月的資料，不必再請求一次。
  const resolved = useRef<string | null>(null);
  // 每次送出請求（初次、ledger:updated、重試）都遞增；只有最新且未被清除的那次能提交 data／error。
  // 同月份的較早請求晚到時，不論成功或失敗都不會蓋掉較新的結果。
  const latest = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    async function load() {
      const request = ++latest.current;
      const stale = () => cancelled || request !== latest.current;
      const params = new URLSearchParams();
      if (key) params.set("month", key);
      if (groups) params.set("groups", groups);
      const query = params.toString();
      const response = await fetch(`/api/v1/analysis/month${query ? `?${query}` : ""}`, { cache: "no-store" }).catch(() => null);
      if (stale()) return;
      if (response?.status === 422) { setResult({ key, error: "range" }); return; }
      const body = response?.ok ? await response.json().catch(() => null) as Spending | null : null;
      if (stale()) return;
      if (!body || (key && body.month !== key)) { setResult({ key, error: "load" }); return; }
      if (!key) resolved.current = body.month;
      setResult({ key, data: body });
    }
    // 延到下一個 microtask：開發模式重複執行 effect 時，先被清除的那次不會送出請求。
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (key && resolved.current === key) resolved.current = null;
      else void load();
    });
    const reload = () => { void load(); };
    window.addEventListener("ledger:updated", reload);
    return () => { cancelled = true; window.removeEventListener("ledger:updated", reload); };
  }, [key, enabled, attempt, groups]);

  const matches = result && (result.key === key || (result.key === "" && result.data?.month === key));
  return {
    data: matches ? result.data ?? null : null,
    error: matches ? result.error ?? null : null,
    retry: () => { setResult(null); setAttempt((value) => value + 1); },
    /** 重新開始（切回單月去向、回本月）：丟掉上一次的回應，新資料回來前顯示骨架。 */
    clear: () => setResult(null),
  };
}

// ── 文字與網址 ─────────────────────────────────────────────────────────

const monthWord = (month: string) => `${Number(month.slice(5))} 月`;
const dayWord = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const periodWord = (from: string, to: string) => `${dayWord(from)}–${dayWord(to)}`;
/** 差額一律帶 +／−，不只靠顏色表達增減。 */
const differenceAmount = (value: number) => (value > 0 ? `+${ntd(value)}` : value < 0 ? `−${ntd(value)}` : ntd(0));
const differenceWord = (value: number) => (value > 0 ? "同期多" : value < 0 ? "同期少" : "與上期相同");

const BY_OPTIONS: { value: SpendingBy; label: string }[] = [{ value: "category", label: "分類" }, { value: "merchant", label: "商家" }, { value: "title", label: "項目" }];
const SORT_OPTIONS: { value: SpendingSort; label: string }[] = [{ value: "amount", label: "金額" }, { value: "count", label: "筆數" }, { value: "increase", label: "增加最多" }];

const rangeOf = (period: { from: string; to: string }) => ({ kind: "range" as const, from: period.from, to: period.to });

/** 下鑽到所有紀錄：日期（整月或比較期間）＋支出＋伺服器提供的精確條件＋返回分析的導覽脈絡（總覽不帶）。 */
export function recordsHref(period: { kind: "month"; month: string } | { kind: "range"; from: string; to: string }, filter: Filter, returnTo?: string) {
  const params = new URLSearchParams();
  if (period.kind === "month") params.set("month", period.month);
  else { params.set("from", period.from); params.set("to", period.to); }
  params.set("recordType", "expense");
  for (const field of ["categoryId", "categoryScope", "merchant", "noMerchant", "title"] as const) {
    const value = filter[field];
    if (value) params.set(field, value);
  }
  if (returnTo) params.set("returnTo", returnTo);
  return `/records?${params}`;
}

function previousStateNote(comparison: Comparison) {
  const previous = monthWord(comparison.previous.month);
  switch (comparison.previousState) {
    case "zero": return "上期淨支出為 0";
    case "negative": return "上期退款多於消費";
    case "no_records": return comparison.basis === "full_month" ? `${previous}無紀錄` : `${previous}同期無紀錄`;
    default: return null;
  }
}

// ── 畫面 ───────────────────────────────────────────────────────────────

function SpendingSummary({ data, returnTo }: { data: Spending; returnTo: string }) {
  const readOnly = useReadOnly();
  const { totals } = data;
  const month = monthWord(data.month);
  const empty = totals.expenseCount === 0 && totals.refundCount === 0;
  return <section className="panel spending-summary" aria-label="單月摘要">
    <span className="budget-figure-label">{month}已記帳支出</span>
    <strong className="analysis-figure-value">{signedNtd(totals.expense)}</strong>
    {empty
      ? <div className="spending-empty"><p>{month}還沒有消費／退款紀錄</p>{!readOnly && <Button type="button" variant="light" color="ledger" onClick={() => window.dispatchEvent(new Event("ledger:open-entry"))}>記一筆</Button>}</div>
      : <p className="spending-summary-split">消費 {ntd(totals.grossExpense)}（{totals.expenseCount} 筆）・退款 {ntd(totals.refunds)}（{totals.refundCount} 筆）</p>}
    {totals.expense < 0 && <p className="callout warning">退款超過當月消費：消費 {ntd(totals.grossExpense)}、退款 {ntd(totals.refunds)}，淨額 <strong className="expense">{signedNtd(totals.expense)}</strong></p>}
    {data.includesFutureDated && <p className="spending-note">含本月未來日期的已記帳資料（今天 {dayWord(data.asOf)} 之後）</p>}
    {!data.comparison && <p className="spending-note">未來月份不提供同期比較。</p>}
    {!empty && <Link className="text-link spending-summary-link" href={recordsHref({ kind: "month", month: data.month }, {}, returnTo)}>查看 {month}所有支出 →</Link>}
  </section>;
}

function ComparisonPanel({ comparison, month, returnTo }: { comparison: Comparison; month: string; returnTo: string }) {
  const { current, previous, difference, changePercent } = comparison;
  const fullMonth = comparison.basis === "full_month";
  const previousLabel = previous.month.slice(0, 4) === month.slice(0, 4) ? monthWord(previous.month) : formatLedgerMonth(previous.month);
  const note = previousStateNote(comparison);
  return <section className="panel spending-comparison" aria-label="同期比較">
    <h2>{fullMonth ? `與 ${previousLabel}比較` : `${periodWord(current.from, current.to)} 與 ${periodWord(previous.from, previous.to)} 比較`}</h2>
    <dl className="spending-comparison-figures">
      <div><dt>本期 {fullMonth ? monthWord(month) : periodWord(current.from, current.to)}</dt><dd>{signedNtd(current.totals.expense)}</dd></div>
      <div><dt>上期 {fullMonth ? previousLabel : periodWord(previous.from, previous.to)}</dt><dd>{signedNtd(previous.totals.expense)}</dd></div>
      <div><dt>同期差額</dt><dd><strong>{differenceAmount(difference)}</strong> <small>{differenceWord(difference)}{changePercent !== null && difference !== 0 ? `（${Math.abs(changePercent)}%）` : ""}</small></dd></div>
    </dl>
    {note && <p className="spending-note">{note}</p>}
    <p className="spending-note">依已記帳支出比較，退款計在退款當月；與上方整月已記帳值分開計算。</p>
    <div className="spending-comparison-links">
      <Link className="text-link" href={recordsHref(rangeOf(current), {}, returnTo)}>看本期同期紀錄</Link>
      <Link className="text-link" href={recordsHref(rangeOf(previous), {}, returnTo)}>看上期同期紀錄</Link>
    </div>
  </section>;
}

function GroupFigures({ group, share }: { group: Group; share: number | null | undefined }) {
  return <span className="spending-row-figures">
    <strong>{signedNtd(group.month.expense)}</strong>
    <small>{group.month.expenseCount} 筆</small>
    {share !== undefined && <small className="spending-row-share">{share === null ? "—" : `${share}%`}</small>}
  </span>;
}

function GroupMeta({ group }: { group: Group }) {
  return <div className="spending-row-meta">
    {group.previousOnly && <span className="spending-tag">上期才有</span>}
    {group.month.refundCount > 0 && <span>退款 {group.month.refundCount} 筆・{ntd(group.month.refunds)}</span>}
    {group.difference !== null && <span>同期差額 {differenceAmount(group.difference)}（{differenceWord(group.difference)}）</span>}
  </div>;
}

/** 原生 details（比較細節、子類別）。曾試過第一次展開才產生內容，但 CPU 降速時會造成下鑽導覽卡住，已還原；見技術計畫第 21 節。 */
function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return <details className="spending-disclosure">
    <summary>{summary}</summary>
    {children}
  </details>;
}

function SpendingRow({ group, data, shareAvailable, returnTo, withIcon }: { group: Group; data: Spending; shareAvailable: boolean; returnTo: string; withIcon: boolean }) {
  const comparison = data.comparison;
  const share = shareAvailable ? group.share : null;
  const amountLabel = `${signedNtd(group.month.expense)}，消費 ${group.month.expenseCount} 筆${group.month.refundCount > 0 ? `、退款 ${group.month.refundCount} 筆` : ""}`;
  const children = group.children ?? [];
  return <li className="spending-row" data-previous-only={group.previousOnly || undefined}>
    <Link className="spending-row-main" href={recordsHref({ kind: "month", month: data.month }, group.filter, returnTo)} aria-label={`${group.label}，${amountLabel}`}>
      {withIcon && <CategoryTile names={[group.label]} size="sm" />}
      <span className="spending-row-name">{group.label}</span>
      <GroupFigures group={group} share={share} />
    </Link>
    {typeof share === "number" && <span className="spending-share" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, share))}%` }} /></span>}
    <GroupMeta group={group} />
    {comparison && group.comparisonCurrent !== null && group.comparisonPrevious !== null && <Disclosure summary="比較細節">
      <dl className="spending-disclosure-body">
        <div><dt>本期 {periodWord(comparison.current.from, comparison.current.to)}</dt><dd>{signedNtd(group.comparisonCurrent)}</dd></div>
        <div><dt>上期 {periodWord(comparison.previous.from, comparison.previous.to)}</dt><dd>{signedNtd(group.comparisonPrevious)}</dd></div>
      </dl>
      <div className="spending-comparison-links">
        <Link className="text-link" href={recordsHref(rangeOf(comparison.current), group.filter, returnTo)} aria-label={`看「${group.label}」本期同期紀錄`}>本期同期紀錄</Link>
        <Link className="text-link" href={recordsHref(rangeOf(comparison.previous), group.filter, returnTo)} aria-label={`看「${group.label}」上期同期紀錄`}>上期同期紀錄</Link>
      </div>
    </Disclosure>}
    {children.length > 0 && <Disclosure summary={`看「${group.label}」的子類別`}>
      <ul className="spending-children">{children.map((child) => <li key={child.key}>
        <Link className="spending-row-main" href={recordsHref({ kind: "month", month: data.month }, child.filter, returnTo)} aria-label={`${child.label}，${signedNtd(child.month.expense)}，消費 ${child.month.expenseCount} 筆`}>
          <span className="spending-row-name">{child.label}</span>
          <GroupFigures group={child} share={undefined} />
        </Link>
        <GroupMeta group={child} />
      </li>)}</ul>
    </Disclosure>}
  </li>;
}

function SpendingGroups({ data, state, onChange, returnTo }: { data: Spending; state: MonthAnalysis; onChange: (next: MonthAnalysis) => void; returnTo: string }) {
  const compact = useMediaQuery("(max-width: 920px)", false, { getInitialValueInEffect: false });
  const groups = sortSpendingGroups(data.groups[state.by] ?? [], state.sort);
  const shareAvailable = data.shareAvailable[state.by] ?? false;
  const limit = compact ? VISIBLE_ROWS.compact : VISIBLE_ROWS.desktop;
  const shown = state.all ? groups : groups.slice(0, limit);
  const previousOnly = groups.filter((group) => group.previousOnly).length;
  const sortOptions = data.comparison ? SORT_OPTIONS : SORT_OPTIONS.filter((option) => option.value !== "increase");
  return <section className="panel analysis-panel spending-groups" aria-label="花在哪裡">
    <div className="analysis-panel-heading">
      <h2>花在哪裡</h2>
      <div className="spending-controls">
        <SegmentedControl aria-label="彙總依據" value={state.by} onChange={(value) => onChange({ ...state, by: value as SpendingBy })} data={BY_OPTIONS} />
        <SegmentedControl aria-label="排序" value={state.sort} onChange={(value) => onChange({ ...state, sort: value as SpendingSort })} data={sortOptions} />
      </div>
    </div>
    {state.by === "title" && <p className="spending-note">依記帳名稱彙總，同名不代表同一商品。</p>}
    {!shareAvailable && groups.length > 0 && <p className="spending-note">有退款多於消費的組，或整月淨額不是正數，占比以「—」表示。</p>}
    {groups.length === 0
      ? <p className="analysis-empty-note">這個月與上期都沒有消費或退款紀錄。</p>
      : <ul className="spending-list" aria-label="花費去向列表">{shown.map((group) => <SpendingRow key={group.key} group={group} data={data} shareAvailable={shareAvailable} returnTo={returnTo} withIcon={state.by === "category"} />)}</ul>}
    {groups.length > limit && <Button type="button" variant="subtle" color="ledger" className="spending-expand" aria-expanded={state.all} onClick={() => onChange({ ...state, all: !state.all })}>
      {state.all ? "收合" : `顯示全部 ${groups.length} 組${previousOnly > 0 ? `（含上期 ${previousOnly} 組）` : ""}`}
    </Button>}
  </section>;
}

/** 單月去向（N01 規格 4.2）：摘要、獨立同期比較、花在哪裡。 */
export function MonthlySpendingView({ data, error, state, onChange, onRetry, onReset }: {
  data: Spending | null;
  error: "load" | "range" | null;
  state: MonthAnalysis;
  onChange: (next: MonthAnalysis) => void;
  onRetry: () => void;
  onReset: (mode: "month" | "trend") => void;
}) {
  if (error === "range") return <InvalidPeriodNotice kind="month" onReset={onReset} />;
  if (error === "load") return <div className="notice-banner" role="alert"><p>目前無法載入分析資料。</p><Button type="button" variant="default" onClick={onRetry}>重新載入</Button></div>;
  if (!data) return <section className="panel" aria-busy="true"><Stack role="status" aria-label="正在載入分析"><Skeleton height={72} /><Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} /></Stack></section>;
  const returnTo = analysisHref({ ...state, month: state.month ?? data.month })!;
  return <>
    <div className="card-row spending-top">
      <SpendingSummary data={data} returnTo={returnTo} />
      {data.comparison && <ComparisonPanel comparison={data.comparison} month={data.month} returnTo={returnTo} />}
    </div>
    <SpendingGroups data={data} state={state} onChange={onChange} returnTo={returnTo} />
  </>;
}

/** 月份或起訖期間不正確（P5）：說明並提供重設；重設前不載入、不顯示替代期間的數字。 */
export function InvalidPeriodNotice({ kind, onReset }: { kind: "month" | "trend"; onReset: (mode: "month" | "trend") => void }) {
  return <div className="notice-banner analysis-invalid" role="alert">
    <p>{kind === "month" ? "分析期間不正確：月份應為 YYYY-MM，例如 2026-11。" : "統計範圍不正確：起始月份不能晚於結束月份，範圍最多 24 個月。"}</p>
    <div className="analysis-invalid-actions">
      <Button type="button" variant="default" onClick={() => onReset("month")}>回本月</Button>
      <Button type="button" variant="default" onClick={() => onReset("trend")}>重設近 6 個月</Button>
    </div>
  </div>;
}
