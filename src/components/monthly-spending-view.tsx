"use client";

import { useReadOnly } from "@/components/partner-view";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button, Popover, RingProgress, SegmentedControl, Skeleton, Stack, VisuallyHidden } from "@mantine/core";
import { ArrowDownWideNarrow, ChevronDown, ChevronRight } from "lucide-react";
import { useElementSize, useMediaQuery } from "@mantine/hooks";
import type { Schemas } from "@/contracts";
import { plainAmount, signedAmount } from "@/lib/format";
import { categoryIcon } from "@/lib/category-icons";
import { analysisHref, type MonthAnalysis, type SpendingBy, type SpendingSort } from "@/lib/analysis-url";
import { sortSpendingGroups, VISIBLE_ROWS } from "@/lib/spending-sort";
import { CategoryTile } from "@/components/category-tile";
import { InfoTip } from "@/components/info-tip";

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

/** 支出的口徑；摘要與趨勢的 ⓘ 共用同一句（A02）。 */
export const EXPENSE_BASIS = "已記帳支出，已扣退款；退款算在退款當月";

const BY_OPTIONS: { value: SpendingBy; label: string }[] = [{ value: "category", label: "分類" }, { value: "merchant", label: "商家" }, { value: "title", label: "項目" }];
const SORT_OPTIONS: { value: SpendingSort; label: string }[] = [{ value: "amount", label: "金額" }, { value: "count", label: "筆數" }, { value: "increase", label: "增加最多" }];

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

/** 上期淨額為 0、為負或沒有紀錄時改寫狀態，不下多／少結論。 */
function previousStateNote(comparison: Comparison) {
  const previous = monthWord(comparison.previous.month);
  switch (comparison.previousState) {
    case "zero": return "上期淨支出為 0";
    case "negative": return "上期退款多於消費";
    case "no_records": return comparison.basis === "full_month" ? `${previous}無紀錄` : `${previous}同期無紀錄`;
    default: return null;
  }
}

/** 比較標籤：本月與上月同期比（1 日到今天），已過完的月份與上月整月比；不寫百分比（A02）。 */
export function comparisonLabel(comparison: Comparison) {
  const note = previousStateNote(comparison);
  if (note) return note;
  const target = `${monthWord(comparison.previous.month)}${comparison.basis === "full_month" ? "" : "同期"}`;
  if (comparison.difference === 0) return `和 ${target}相同`;
  return `比 ${target}${comparison.difference > 0 ? "多" : "少"} ${plainAmount(comparison.difference)}`;
}
const trendOf = (comparison: Comparison) => (previousStateNote(comparison) || comparison.difference === 0 ? "flat" : comparison.difference > 0 ? "up" : "down");

// ── 畫面 ───────────────────────────────────────────────────────────────

/** 同期差額：↑／↓＋金額，相同寫「持平」；螢幕閱讀器念「比上期多／少」，不只靠箭頭與顏色。 */
function Change({ value }: { value: number | null }) {
  if (value === null) return <span className="analysis-change" />;
  if (value === 0) return <span className="analysis-change">持平</span>;
  return <span className="analysis-change" data-trend={value > 0 ? "up" : "down"}>
    <span aria-hidden="true">{value > 0 ? "↑" : "↓"}{plainAmount(value)}</span>
    <VisuallyHidden>比上期{value > 0 ? "多" : "少"} {plainAmount(value)}</VisuallyHidden>
  </span>;
}

/** 分類占比：手機一條色條、桌機一個環（撐滿摘要卡剩下的高度）。前五類各一段，其餘併成一段。 */
function CategoryMix({ groups, compact }: { groups: Group[]; compact: boolean }) {
  const positive = groups.filter((group) => group.month.expense > 0).sort((a, b) => b.month.expense - a.month.expense);
  const total = positive.reduce((sum, group) => sum + group.month.expense, 0);
  if (total <= 0) return null;
  const parts: { key: string; value: number; tone?: string }[] = positive.slice(0, 5).map((group) => ({ key: group.key, value: group.month.expense, tone: categoryIcon([group.label]).tone }));
  const rest = positive.slice(5).reduce((sum, group) => sum + group.month.expense, 0);
  if (rest > 0) parts.push({ key: "rest", value: rest });
  if (compact) return <div className="analysis-mix-bar" role="img" aria-label="分類占比">
    {parts.map((part) => <span key={part.key} data-tone={part.tone} style={{ flexGrow: part.value }} />)}
  </div>;
  return <MixRing parts={parts} total={total} />;
}

const RING_MAX = 320;

/** 桌機的占比環：Mantine RingProgress，尺寸跟著容器寬度（最大 320px）。每段帶 data-tone，顏色取 --tile-ink。 */
function MixRing({ parts, total }: { parts: { key: string; value: number; tone?: string }[]; total: number }) {
  const { ref, width } = useElementSize();
  const size = Math.floor(Math.min(width, RING_MAX));
  return <div ref={ref} className="analysis-mix-ring" role="img" aria-label="分類占比">
    {size > 0 && <RingProgress
      size={size}
      thickness={Math.round(size * 0.1)}
      sectionGap={2}
      rootColor="var(--color-line)"
      sections={parts.map((part) => ({ value: (part.value / total) * 100, color: "var(--tile-ink, var(--color-chart-muted))", "data-tone": part.tone }))}
    />}
  </div>;
}

/**
 * 單月摘要（A02）：一個大數字＋分類占比；手機的比較標籤也放在這張卡裡。整張卡點下去是當月全部支出，
 * 口徑與未來日期的提醒收進 ⓘ，不再列消費／退款分項與筆數。
 */
function SpendingSummary({ data, returnTo, compact }: { data: Spending; returnTo: string; compact: boolean }) {
  const readOnly = useReadOnly();
  const { totals } = data;
  const month = monthWord(data.month);
  const empty = totals.expenseCount === 0 && totals.refundCount === 0;
  return <section className="panel analysis-hero spending-summary page-fill" aria-label="單月摘要">
    <div className="analysis-hero-label">
      <Link className="analysis-hero-link" href={recordsHref({ kind: "month", month: data.month }, {}, returnTo)}>{month}支出</Link>
      <InfoTip label="支出的說明">{EXPENSE_BASIS}{data.includesFutureDated ? `。含今天 ${dayWord(data.asOf)} 之後的已記帳資料` : ""}。</InfoTip>
      <ChevronRight className="analysis-hero-chevron" size={18} strokeWidth={1.75} aria-hidden="true" />
    </div>
    <strong className="analysis-hero-value">{signedAmount(totals.expense)}</strong>
    {totals.expense < 0 && <p className="analysis-hero-warning">退款超過當月消費</p>}
    {compact && data.comparison && <ComparisonTag comparison={data.comparison} />}
    {empty
      ? <div className="spending-empty"><p>{month}還沒有消費／退款紀錄</p>{!readOnly && <Button type="button" variant="light" color="ledger" onClick={() => window.dispatchEvent(new Event("ledger:open-entry"))}>記一筆</Button>}</div>
      : <CategoryMix groups={data.groups.category ?? []} compact={compact} />}
  </section>;
}

/** 手機：摘要卡裡的一個比較標籤。 */
function ComparisonTag({ comparison }: { comparison: Comparison }) {
  return <section className="analysis-compare-tag" aria-label="同期比較" data-trend={trendOf(comparison)}>{comparisonLabel(comparison)}</section>;
}

/** 桌機：摘要下方的小卡，本期與上期兩條橫條＋同一個比較標籤，不再有註解句與下鑽連結。 */
function ComparisonCard({ comparison, month }: { comparison: Comparison; month: string }) {
  const { current, previous } = comparison;
  const fullMonth = comparison.basis === "full_month";
  const largest = Math.max(current.totals.expense, previous.totals.expense, 1);
  const width = (value: number) => `${(Math.max(value, 0) / largest) * 100}%`;
  return <section className="panel analysis-compare" aria-label="同期比較">
    <div className="analysis-card-heading">
      <h2>與 {monthWord(previous.month)}{fullMonth ? "" : "同期"}</h2>
      <span className="analysis-compare-tag" data-trend={trendOf(comparison)}>{comparisonLabel(comparison)}</span>
    </div>
    <dl className="analysis-compare-bars">
      <div><dt>{fullMonth ? monthWord(month) : periodWord(current.from, current.to)}</dt><dd><span className="analysis-bar"><span style={{ width: width(current.totals.expense) }} /></span><strong>{signedAmount(current.totals.expense)}</strong></dd></div>
      <div data-previous><dt>{fullMonth ? monthWord(previous.month) : periodWord(previous.from, previous.to)}</dt><dd><span className="analysis-bar"><span style={{ width: width(previous.totals.expense) }} /></span><strong>{signedAmount(previous.totals.expense)}</strong></dd></div>
    </dl>
  </section>;
}

/** 花在哪裡的一列（A02）：名稱、占比條、占比、金額、同期差額；金額已扣退款，不另列筆數與退款。 */
function SpendingRow({ group, data, shareAvailable, returnTo, byCategory }: { group: Group; data: Spending; shareAvailable: boolean; returnTo: string; byCategory: boolean }) {
  const [open, setOpen] = useState(false);
  const share = shareAvailable && typeof group.share === "number" ? group.share : null;
  const shareText = share === null ? "—" : `${share}%`;
  const children = group.children ?? [];
  const change = data.comparison && group.difference !== null
    ? group.difference === 0 ? "，與上期持平" : `，比上期${group.difference > 0 ? "多" : "少"} ${plainAmount(group.difference)}`
    : "";
  return <li className="analysis-row">
    <Link className="analysis-row-main" href={recordsHref({ kind: "month", month: data.month }, group.filter, returnTo)} aria-label={`${group.label}，${signedAmount(group.month.expense)}，占比 ${shareText}${change}`}>
      {byCategory && <CategoryTile names={[group.label]} size="sm" />}
      <span className="analysis-row-name">{group.label}</span>
      <span className="analysis-bar" aria-hidden="true"><span data-tone={byCategory ? categoryIcon([group.label]).tone : undefined} style={{ width: `${Math.min(100, Math.max(0, share ?? 0))}%` }} /></span>
      <span className="analysis-row-share">{shareText}</span>
      <strong className="analysis-row-amount">{signedAmount(group.month.expense)}</strong>
      {data.comparison && <Change value={group.difference} />}
    </Link>
    {children.length > 0 && <button type="button" className="analysis-row-toggle" aria-expanded={open} aria-label={`展開${group.label}的子類別`} onClick={() => setOpen(!open)}><ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" /></button>}
    {open && <ul className="analysis-children">{children.map((child) => <li key={child.key}>
      <Link href={recordsHref({ kind: "month", month: data.month }, child.filter, returnTo)}><span>{child.label}</span><strong>{signedAmount(child.month.expense)}</strong></Link>
    </li>)}</ul>}
  </li>;
}

/**
 * 排序選單（A02）：按鈕「排序：{目前排序}」，打開後是 menu＋menuitemradio（Mantine Menu 會把 role 固定成 menuitem，所以自己做）。
 * 打開時焦點落在目前的選項，上下鍵移動、Enter 選定，Escape 或選完關閉並回到按鈕。
 */
function SortMenu({ value, options, onChange }: { value: SpendingSort; options: { value: SpendingSort; label: string }[]; onChange: (value: SpendingSort) => void }) {
  const [opened, setOpened] = useState(false);
  const label = SORT_OPTIONS.find((option) => option.value === value)?.label ?? "金額";
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  };
  return <Popover opened={opened} onChange={setOpened} position="bottom-end" shadow="md" trapFocus returnFocus withinPortal>
    <Popover.Target>
      <Button type="button" variant="subtle" color="gray" className="analysis-sort" aria-label={`排序：${label}`} aria-haspopup="menu" aria-expanded={opened} leftSection={<ArrowDownWideNarrow size={16} strokeWidth={1.75} aria-hidden="true" />} onClick={() => setOpened(!opened)}>{label}</Button>
    </Popover.Target>
    <Popover.Dropdown className="analysis-sort-menu">
      <div role="menu" aria-label="排序" onKeyDown={move}>
        {options.map((option) => <button key={option.value} type="button" role="menuitemradio" aria-checked={option.value === value} tabIndex={option.value === value ? 0 : -1} onClick={() => { setOpened(false); onChange(option.value); }}>{option.label}</button>)}
      </div>
    </Popover.Dropdown>
  </Popover>;
}

function SpendingGroups({ data, state, onChange, returnTo, compact }: { data: Spending; state: MonthAnalysis; onChange: (next: MonthAnalysis) => void; returnTo: string; compact: boolean }) {
  const groups = sortSpendingGroups(data.groups[state.by] ?? [], state.sort);
  const shareAvailable = data.shareAvailable[state.by] ?? false;
  const limit = compact ? VISIBLE_ROWS.compact : VISIBLE_ROWS.desktop;
  const shown = state.all ? groups : groups.slice(0, limit);
  const sortOptions = data.comparison ? SORT_OPTIONS : SORT_OPTIONS.filter((option) => option.value !== "increase");
  const notes = [state.by === "title" ? "依記帳名稱彙總，同名不代表同一商品。" : "", !shareAvailable && groups.length > 0 ? "有退款多於消費的組，或整月淨額不是正數時，占比以「—」表示。" : ""].filter(Boolean);
  return <section className="panel analysis-panel analysis-spending" aria-label="花在哪裡">
    <div className="analysis-card-heading">
      <h2>花在哪裡</h2>
      {notes.length > 0 && <InfoTip label="花在哪裡的說明">{notes.join("")}</InfoTip>}
      <div className="analysis-card-tools">
        <SegmentedControl aria-label="彙總依據" value={state.by} onChange={(value) => onChange({ ...state, by: value as SpendingBy })} data={BY_OPTIONS} />
        <SortMenu value={state.sort} options={sortOptions} onChange={(sort) => onChange({ ...state, sort })} />
      </div>
    </div>
    {groups.length === 0
      ? <p className="analysis-empty-note">這個月與上期都沒有消費或退款紀錄。</p>
      : <ul className="analysis-rows" aria-label="花費去向列表">{shown.map((group) => <SpendingRow key={group.key} group={group} data={data} shareAvailable={shareAvailable} returnTo={returnTo} byCategory={state.by === "category"} />)}</ul>}
    {groups.length > limit && <Button type="button" variant="subtle" color="ledger" className="analysis-expand" aria-expanded={state.all} onClick={() => onChange({ ...state, all: !state.all })}>
      {state.all ? "收合" : `顯示全部 ${groups.length} 組`}
    </Button>}
  </section>;
}

/** 單月去向（N01 規格 4.2，A02 精簡）：左邊摘要（＋桌機的同期比較），右邊花在哪裡；整塊撐滿主框架。 */
export function MonthlySpendingView({ data, error, state, onChange, onRetry, onReset }: {
  data: Spending | null;
  error: "load" | "range" | null;
  state: MonthAnalysis;
  onChange: (next: MonthAnalysis) => void;
  onRetry: () => void;
  onReset: (mode: "month" | "trend") => void;
}) {
  const compact = useMediaQuery("(max-width: 920px)", false, { getInitialValueInEffect: false });
  if (error === "range") return <InvalidPeriodNotice kind="month" onReset={onReset} />;
  if (error === "load") return <div className="notice-banner" role="alert"><p>目前無法載入分析資料。</p><Button type="button" variant="default" onClick={onRetry}>重新載入</Button></div>;
  if (!data) return <section className="panel page-fill" aria-busy="true"><Stack role="status" aria-label="正在載入分析"><Skeleton height={72} /><Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} /></Stack></section>;
  const returnTo = analysisHref({ ...state, month: state.month ?? data.month })!;
  return <div className="card-row analysis-month page-fill">
    <div className="card-stack analysis-month-side">
      <SpendingSummary data={data} returnTo={returnTo} compact={compact} />
      {!compact && data.comparison && <ComparisonCard comparison={data.comparison} month={data.month} />}
    </div>
    <SpendingGroups data={data} state={state} onChange={onChange} returnTo={returnTo} compact={compact} />
  </div>;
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
