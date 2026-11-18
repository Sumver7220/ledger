"use client";

import { useReadOnly } from "@/components/partner-view";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, SegmentedControl, Skeleton, Stack, Switch } from "@mantine/core";
import { MonthPickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { ntd, signedNtd, taipeiToday } from "@/lib/format";
import { formatLedgerMonth } from "@/lib/ledger-month";
import { paymentMethodLabel } from "@/lib/payment-methods";
import { monthlyChartScale, monthlyChartTickLabel } from "@/lib/monthly-chart";
import { analysisHref, DEFAULT_MONTH_ANALYSIS, DEFAULT_TREND_ANALYSIS, isValidTrendRange, parseAnalysisParams, settleForMonthState, type AnalysisState, type MonthAnalysis, type MonthRange } from "@/lib/analysis-url";
import { analysisRestartVersion, finishAnalysisRestart, isAnalysisRestartPending, subscribeAnalysisRestart } from "@/lib/analysis-restart";
import { MonthSwitcher } from "@/components/month-switcher";
import { InvalidPeriodNotice, MonthlySpendingView, useMonthlySpending } from "@/components/monthly-spending-view";

type Analysis = Schemas["Analysis"];
type MonthRow = Analysis["monthly"][number];
type BreakdownItem = Schemas["AnalysisBreakdownItem"];
type BreakdownKind = "category" | "source" | "method";
type Range = MonthRange;

const monthWord = (month: string) => `${Number(month.slice(5))} 月`;
const shiftMonth = (month: string, delta: number) => {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year!, value! - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthCount = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5)) - Number(from.slice(5)) + 1;
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

function rangeLabel(from: string, to: string) {
  if (from === to) return formatLedgerMonth(from);
  return `${formatLedgerMonth(from)}至 ${from.slice(0, 4) === to.slice(0, 4) ? monthWord(to) : formatLedgerMonth(to)}`;
}

/**
 * 結束月份與上月整月的比較。結束月份尚未過完（以伺服器 asOf 判定）時不下多／少結論，改由單月同期比較回答；
 * 舊回應沒有 asOf 時無法判定，也不顯示結論，不用瀏覽器日期猜。
 */
function ComparisonNote({ comparison, asOf, onOpenMonth }: { comparison: Analysis["comparison"]; asOf?: string; onOpenMonth: (month: string) => void }) {
  if (!asOf) return <p>無法確認月份是否已結束，暫不比較。</p>;
  if (comparison.month >= asOf.slice(0, 7)) {
    return <>
      <p>月份尚未結束，不與上月整月比較。</p>
      {comparison.month === asOf.slice(0, 7) && <Button type="button" variant="subtle" color="ledger" className="analysis-same-period" onClick={() => onOpenMonth(comparison.month)}>看 {monthWord(comparison.month)}同期比較</Button>}
    </>;
  }
  return <p>{comparisonText(comparison)}</p>;
}

function comparisonText({ previousMonth, expense, previousExpense, changePercent }: Analysis["comparison"]) {
  const previous = monthWord(previousMonth);
  if (changePercent === null) return `${previous}沒有支出可以比較`;
  const difference = expense - previousExpense;
  if (difference === 0) return `和 ${previous}相同`;
  return `比 ${previous}${difference > 0 ? "多" : "少"} ${ntd(difference)}（${Math.abs(changePercent)}%）`;
}

function MonthlyChart({ months }: { months: MonthRow[] }) {
  const [active, setActive] = useState<string | null>(null);
  // 收入通常比支出大一個數量級，共用刻度會把支出壓成一條線；預設只畫支出，需要時再加收入。
  const [showIncome, setShowIncome] = useState(false);
  const scale = monthlyChartScale(months.flatMap((month) => showIncome ? [month.expense, month.income] : [month.expense]));
  const columns = { gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` };
  const labelStep = months.length <= 6 ? 1 : months.length <= 12 ? 2 : 3;
  return <figure className="analysis-chart">
    <figcaption className="analysis-legend">
      <span><i className="analysis-key-expense" />支出（已扣退款）</span>
      {showIncome && <span><i className="analysis-key-income" />收入</span>}
      <Switch className="analysis-income-toggle" size="xs" label="同時顯示收入" checked={showIncome} onChange={(event) => setShowIncome(event.currentTarget.checked)} />
    </figcaption>
    <div className="analysis-chart-plot">
      {scale.ticks.map((value) => <div className={`analysis-chart-grid${value === 0 ? " analysis-chart-zero" : ""}`} key={value} style={{ bottom: `${scale.position(value)}%` }}><span>{monthlyChartTickLabel(value)}</span></div>)}
      <div className="analysis-chart-columns" style={columns} role="group" aria-label="每月支出與收入長條圖，數字也列在下方表格">
        {months.map((month, index) => <div
          key={month.month} className="analysis-chart-column" tabIndex={0}
          aria-label={`${formatLedgerMonth(month.month)}：支出 ${signedNtd(month.expense)}，收入 ${ntd(month.income)}`}
          onPointerEnter={() => setActive(month.month)} onPointerLeave={() => setActive(null)}
          onFocus={() => setActive(month.month)} onBlur={() => setActive(null)} onClick={() => setActive(month.month)}
        >
          <i className={`analysis-bar-expense${month.expense < 0 ? " analysis-bar-negative" : ""}${showIncome ? "" : " analysis-bar-single"}`} style={scale.bar(month.expense)} />
          {showIncome && <i className="analysis-bar-income" style={scale.bar(month.income)} />}
          {month.expense < 0 && months.length <= 6 && <small className="analysis-negative-label" style={{ bottom: `${scale.position(0)}%` }} aria-hidden="true">−{Math.abs(month.expense).toLocaleString("zh-TW")}</small>}
          {active === month.month && <div className={`analysis-tooltip${index < months.length / 3 ? " align-start" : index >= (months.length * 2) / 3 ? " align-end" : ""}`} aria-hidden="true">
            <span>{formatLedgerMonth(month.month)}</span>
            <p><i className="analysis-key-expense" /><strong>{signedNtd(month.expense)}</strong> 支出</p>
            <p><i className="analysis-key-income" /><strong>{ntd(month.income)}</strong> 收入</p>
          </div>}
        </div>)}
      </div>
    </div>
    <div className="analysis-chart-labels" style={columns} aria-hidden="true">
      {months.map((month, index) => <span key={month.month} className={(months.length - 1 - index) % labelStep === 0 ? undefined : "analysis-label-sparse"}>{monthWord(month.month)}</span>)}
    </div>
  </figure>;
}

// 大類的金額已含子類別；展開後列出各子類別，直接記在大類上的寫成「未細分」。
function SubcategoryList({ parent, hrefFor }: { parent: BreakdownItem; hrefFor: (item: Pick<BreakdownItem, "key">) => string | null }) {
  const children = (parent.children ?? []).filter((child) => child.expense !== 0 || child.refunds > 0);
  if (!children.length) return null;
  return <details className="analysis-subcategories">
    <summary>看「{parent.label}」的子類別</summary>
    <ul>{children.map((child) => {
      const direct = child.key === parent.key;
      // 直接記在大類上的紀錄無法單獨篩選（篩大類會含子類別），所以不放連結。
      const href = direct ? null : hrefFor(child);
      const label = direct ? `${parent.label}（未細分）` : child.label;
      return <li key={child.key ?? "none"}>
        {href ? <Link className="text-link" href={href}>{label}</Link> : <span>{label}</span>}
        <strong>{signedNtd(child.expense)}</strong>
      </li>;
    })}</ul>
  </details>;
}

function BreakdownList({ items, kind, range }: { items: BreakdownItem[]; kind: BreakdownKind; range: Range }) {
  const shown = items.filter((item) => item.expense !== 0 || item.refunds > 0);
  const total = shown.reduce((sum, item) => sum + Math.max(item.expense, 0), 0);
  const largest = Math.max(...shown.map((item) => item.expense), 1);
  const hrefFor = (item: Pick<BreakdownItem, "key">) => {
    if (!item.key || kind === "method") return null;
    const params = new URLSearchParams({ from: `${range.from}-01`, to: lastDay(range.to), recordType: "expense", [kind === "category" ? "categoryId" : "paymentSourceId"]: item.key });
    return `/records?${params}`;
  };
  if (!shown.length) return <p className="analysis-empty-note">這段期間沒有支出。</p>;
  return <ul className="analysis-breakdown">{shown.map((item) => {
    const label = kind === "method" ? paymentMethodLabel(item.key) : item.label;
    const href = hrefFor(item);
    return <li key={item.key ?? "none"}>
      <div className="analysis-breakdown-head">
        {href ? <Link className="text-link" href={href}>{label}</Link> : <span>{label}</span>}
        <strong>{signedNtd(item.expense)}</strong>
        <small>{total > 0 ? Math.round((Math.max(item.expense, 0) / total) * 100) : 0}%</small>
      </div>
      <div className="analysis-breakdown-track"><i style={{ width: `${(Math.max(item.expense, 0) / largest) * 100}%` }} /></div>
      {item.refunds > 0 && <small className="analysis-breakdown-note">消費 {ntd(item.grossExpense)}，已扣退款 {ntd(item.refunds)}</small>}
      {kind === "category" && item.children && <SubcategoryList parent={item} hrefFor={hrefFor} />}
    </li>;
  })}</ul>;
}

/**
 * 趨勢（既有分析）：範圍、長條圖、支出結構、各月明細與退款影響照舊；網址由外層統一寫入。
 * 範圍不正確（起訖顛倒、超過 24 個月）時不送出請求，顯示提示與重設。
 */
function TrendView({ range, onRangeChange, onReset, onOpenMonth, onNote }: { range: Range | null; onRangeChange: (range: Range) => void; onReset: (mode: "month" | "trend") => void; onOpenMonth: (month: string) => void; onNote: (note: string | null) => void }) {
  const readOnly = useReadOnly();
  const [data, setData] = useState<Analysis | null>(null);
  // 錯誤跟著範圍：重設或換範圍後不沿用上一個範圍的錯誤。
  const rangeKey = range ? `${range.from}:${range.to}` : "";
  const [failure, setFailure] = useState<{ key: string; type: "range" | "load" } | null>(null);
  const error = failure?.key === rangeKey ? failure.type : "";
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<BreakdownKind>("category");
  const invalid = Boolean(range && !isValidTrendRange(range)) || error === "range";

  useEffect(() => {
    if (range && !isValidTrendRange(range)) return;
    let cancelled = false;
    const params = range ? new URLSearchParams({ fromMonth: range.from, toMonth: range.to }) : null;
    async function load() {
      const response = await fetch(`/api/v1/analysis${params ? `?${params}` : ""}`, { cache: "no-store" }).catch(() => null);
      if (cancelled) return;
      if (response?.status === 422) { setData(null); setFailure({ key: rangeKey, type: "range" }); return; }
      const result = response?.ok ? await response.json().catch(() => null) as Analysis | null : null;
      if (cancelled) return;
      if (!result) { setData(null); setFailure({ key: rangeKey, type: "load" }); return; }
      setData(result);
      setFailure(null);
    }
    void load();
    const reload = () => { void load(); };
    window.addEventListener("ledger:updated", reload);
    return () => { cancelled = true; window.removeEventListener("ledger:updated", reload); };
  }, [range, rangeKey, attempt]);

  // 切換範圍時，新資料回來前不把舊範圍的數字留在畫面上。
  const current = !invalid && data && (!range || (data.range.fromMonth === range.from && data.range.toMonth === range.to)) ? data : null;
  const shownRange: Range | null = range ?? (data ? { from: data.range.fromMonth, to: data.range.toMonth } : null);
  // 「近 N 個月」以伺服器的今天為準；還沒有回應時才暫用瀏覽器日期。
  const thisMonth = (data?.asOf ?? taipeiToday()).slice(0, 7);
  const choose = (next: Range) => { setFailure(null); onRangeChange(next); };
  const pickMonth = (field: keyof Range, value: string | null) => {
    if (value && shownRange) choose({ ...shownRange, [field]: value.slice(0, 7) });
  };
  const monthsWithRefunds = current?.monthly.filter((month) => month.refunds > 0) ?? [];
  const hasEntries = current?.monthly.some((month) => month.grossExpense > 0 || month.income > 0 || month.refunds > 0);
  // 範圍說明放在頁首，和單月去向同一個位置，切換模式時頁首結構不變。
  const note = shownRange && !invalid ? `${rangeLabel(shownRange.from, shownRange.to)}，已記帳收支；不含往來本金` : null;
  useEffect(() => { onNote(note); }, [note, onNote]);
  useEffect(() => () => onNote(null), [onNote]);
  const pickerProps = { valueFormat: "YYYY年M月", defaultLevel: "year", maxLevel: "year", monthsListFormat: "M月", yearLabelFormat: "YYYY年", ariaLabels: { nextYear: "下一年", previousYear: "上一年" } } as const;

  return <>
    <div className="analysis-controls" role="group" aria-label="統計範圍">
      <div className="analysis-presets">
        {[3, 6, 12].map((count) => {
          const selected = shownRange?.to === thisMonth && monthCount(shownRange.from, shownRange.to) === count;
          return <Button key={count} type="button" variant={selected ? "light" : "subtle"} color="ledger" aria-pressed={selected} onClick={() => choose({ from: shiftMonth(thisMonth, 1 - count), to: thisMonth })}>近 {count} 個月</Button>;
        })}
      </div>
      <div className="analysis-months">
        <MonthPickerInput label="起始月份" aria-label="起始月份" value={shownRange ? `${shownRange.from}-01` : null} onChange={(value) => pickMonth("from", value)} {...pickerProps} />
        <MonthPickerInput label="結束月份" aria-label="結束月份" value={shownRange ? `${shownRange.to}-01` : null} onChange={(value) => pickMonth("to", value)} {...pickerProps} />
      </div>
    </div>

    {invalid && <InvalidPeriodNotice kind="trend" onReset={onReset} />}
    {error === "load" && <div className="notice-banner" role="alert"><p>目前無法載入分析資料。</p><Button type="button" variant="default" onClick={() => { setFailure(null); setAttempt(attempt + 1); }}>重新載入</Button></div>}
    {!current && !error && !invalid && <section className="panel" aria-busy="true"><Stack role="status" aria-label="正在載入分析資料"><Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} /></Stack></section>}

    {current && shownRange && <>
      {!hasEntries
        ? <section className="panel"><div className="empty-state"><h2>這段期間還沒有收支</h2><p>換一個範圍，或記下第一筆。</p>{!readOnly && <Button type="button" variant="light" color="ledger" onClick={() => window.dispatchEvent(new Event("ledger:open-entry"))}>記一筆</Button>}</div></section>
        : <>
          <section className="panel analysis-summary" aria-label="支出摘要">
            <div className="budget-figures">
              {/* 這頁問的是整段範圍，範圍內支出是主角；最近一個月是次要數字。 */}
              <div className="budget-figure"><span className="budget-figure-label">範圍內支出</span><strong className="analysis-figure-value">{signedNtd(current.totals.expense)}</strong><p>收入 {ntd(current.totals.income)}・淨收支 {signedNtd(current.totals.net)}</p></div>
              <div className="budget-figure"><span className="budget-figure-label">{monthWord(current.comparison.month)}支出</span><strong className="analysis-figure-secondary">{signedNtd(current.comparison.expense)}</strong><ComparisonNote comparison={current.comparison} asOf={current.asOf} onOpenMonth={onOpenMonth} /></div>
            </div>
          </section>

          <div className="analysis-body">
          <section className="panel analysis-panel" aria-label="月份比較">
            <h2>月份比較</h2>
            <MonthlyChart months={current.monthly} />
          </section>

          <section className="panel analysis-panel" aria-label="支出結構">
            <div className="analysis-panel-heading">
              <h2>支出結構</h2>
              <SegmentedControl aria-label="支出結構依據" value={kind} onChange={(value) => setKind(value as BreakdownKind)} data={[{ value: "category", label: "分類" }, { value: "source", label: "付款來源" }, { value: "method", label: "付款方式" }]} />
            </div>
            {/* 三種依據疊在同一格，高度取最長的那份；切換只換看得到的內容，卡片和下方區塊都不會移動。 */}
            <div className="analysis-breakdown-stack">
              {([["category", current.byCategory], ["source", current.byPaymentSource], ["method", current.byPaymentMethod]] as const).map(([option, items]) => <div key={option} className="analysis-breakdown-layer" inert={option !== kind} aria-hidden={option !== kind} data-active={option === kind}>
                <BreakdownList kind={option} range={shownRange} items={items} />
              </div>)}
            </div>
          </section>
          </div>

          <section className="panel analysis-panel" aria-label="各月明細">
            <h2>各月明細</h2>
            <div className="analysis-table-wrap" tabIndex={0} role="region" aria-label="月份比較表">
              <table className="analysis-table">
                <thead><tr><th scope="col">月份</th><th scope="col">支出</th><th scope="col">收入</th><th scope="col">淨收支</th><th scope="col">最高支出分類</th></tr></thead>
                <tbody>{current.monthly.map((month) => {
                  const top = [...month.byCategory].sort((a, b) => b.expense - a.expense)[0];
                  return <tr key={month.month}>
                    <td>{formatLedgerMonth(month.month)}</td>
                    <td>{signedNtd(month.expense)}</td>
                    <td>{ntd(month.income)}</td>
                    <td className={month.net < 0 ? "analysis-negative" : undefined}>{signedNtd(month.net)}</td>
                    <td>{top && top.expense > 0 ? top.category : "—"}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
          </section>

          {monthsWithRefunds.length > 0 && <section className="panel analysis-panel" aria-label="退款影響">
            <h2>退款影響</h2>
            <p className="analysis-panel-note">退款算在退款當月，所以支出是消費減掉退款。</p>
            <div className="analysis-table-wrap" tabIndex={0} role="region" aria-label="退款影響表">
              <table className="analysis-table analysis-table-compact">
                <thead><tr><th scope="col">月份</th><th scope="col">消費</th><th scope="col">退款</th><th scope="col">支出</th></tr></thead>
                <tbody>{monthsWithRefunds.map((month) => <tr key={month.month}>
                  <td>{formatLedgerMonth(month.month)}{month.refundExceedsExpense && <small>退款超過當月消費</small>}</td>
                  <td>{ntd(month.grossExpense)}</td>
                  <td>{ntd(month.refunds)}</td>
                  <td>{signedNtd(month.expense)}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </section>}
        </>}
    </>}
  </>;
}

/** 頁首的說明：趨勢沿用既有範圍文字；單月去向說明口徑。 */
function headingNote(state: AnalysisState, month: string | null) {
  if (state.mode === "month") return `${month ? formatLedgerMonth(month) : "本月"}整月已記帳支出；不含收入與往來本金`;
  return null;
}

type WorkspaceProps = { initialSearch: string };

/**
 * 分析頁（N01）：單月去向（預設）與趨勢。
 * 與所有紀錄相同，push／replace 進來時以網址重建；主導覽「分析」另以 analysis-restart 標記重新開始，
 * 同頁點擊也會回到伺服器本月的預設畫面，不讓 Activity 保留的舊狀態寫回網址。瀏覽器上一頁／下一頁照常保留狀態。
 */
export function AnalysisWorkspace(props: WorkspaceProps) {
  const { bfcacheId } = useRouter();
  const restart = useSyncExternalStore(subscribeAnalysisRestart, analysisRestartVersion, () => 0);
  return <Workspace key={`${bfcacheId}:${restart}`} {...props} />;
}

function Workspace({ initialSearch }: WorkspaceProps) {
  const [restarting] = useState(isAnalysisRestartPending);
  useEffect(() => { if (restarting) finishAnalysisRestart(); }, [restarting]);
  const [state, setState] = useState<AnalysisState>(() => (restarting ? DEFAULT_MONTH_ANALYSIS : parseAnalysisParams(new URLSearchParams(initialSearch))));
  const spending = useMonthlySpending(state.mode === "month" ? state.month : null, state.mode === "month");
  const [asOf, setAsOf] = useState<string | null>(null);

  // 伺服器回應後：補上明確月份（下鑽返回不會跨月換成新的本月），未來月份的「增加最多」改回金額。
  if (state.mode === "month" && spending.data) {
    const next = settleForMonthState(state.month ? state : { ...state, month: spending.data.month }, spending.data.monthState);
    if (next !== state) setState(next);
    if (asOf !== spending.data.asOf) setAsOf(spending.data.asOf);
  }

  // 網址＝目前狀態（replaceState）。路由網址改變時也重寫：主導覽完成後 Next 會把網址設成 /analysis。
  const href = analysisHref(state);
  const routerSearch = useSearchParams().toString();
  useEffect(() => {
    if (href) window.history.replaceState(null, "", href);
  }, [href, routerSearch]);

  const reset = (mode: "month" | "trend") => {
    if (mode === "month") spending.clear();
    setState(mode === "month" ? DEFAULT_MONTH_ANALYSIS : DEFAULT_TREND_ANALYSIS);
  };
  const mode = state.mode === "invalid" ? (state.kind === "month" ? "month" : "trend") : state.mode;
  const month = state.mode === "month" ? state.month ?? spending.data?.month ?? null : null;
  const [trendNote, setTrendNote] = useState<string | null>(null);
  const note = state.mode === "trend" ? trendNote : headingNote(state, month);
  const changeMonth = (next: MonthAnalysis) => setState(next);

  return <main id="main-content" tabIndex={-1} className="page-wrap analysis-page">
    <div className="page-heading analysis-heading">
      <div>
        <h1>分析</h1>
        {/* 趨勢資料回來前先保留說明那一行，手機上切換模式時下方內容不會上下跳。 */}
        {(note || state.mode === "trend") && <p>{note ?? " "}</p>}
      </div>
      <div className="analysis-heading-tools">
        {/* 模式切換固定在最右邊（手機在最上面）；月份切換只在單月去向出現，不會推動它。 */}
        {state.mode === "month" && (month
          ? <MonthSwitcher value={month} currentMonth={asOf?.slice(0, 7) ?? month} label="分析月份" onChange={(next) => { if (next) changeMonth({ ...state, month: next }); }} />
          : <Skeleton className="analysis-month-placeholder" height={40} width={220} />)}
        <SegmentedControl aria-label="分析模式" value={mode} onChange={(value) => { if (value !== mode) reset(value as "month" | "trend"); }} data={[{ value: "month", label: "單月去向" }, { value: "trend", label: "趨勢" }]} />
      </div>
    </div>

    {state.mode === "invalid" && <InvalidPeriodNotice kind={state.kind} onReset={reset} />}
    {state.mode === "month" && <MonthlySpendingView data={spending.data} error={spending.error} state={state} onChange={changeMonth} onRetry={spending.retry} onReset={reset} />}
    {state.mode === "trend" && <TrendView range={state.range} onRangeChange={(range) => setState({ mode: "trend", range })} onReset={reset} onOpenMonth={(target) => { spending.clear(); setState({ ...DEFAULT_MONTH_ANALYSIS, month: target }); }} onNote={setTrendNote} />}
  </main>;
}
