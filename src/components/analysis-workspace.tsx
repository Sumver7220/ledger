"use client";

import { useReadOnly } from "@/components/partner-view";
import Link from "next/link";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Chip, Collapse, SegmentedControl, Skeleton, Stack, Table } from "@mantine/core";
import { LedgerEmpty } from "@/components/ledger-empty";
import { MonthPickerInput } from "@mantine/dates";
import { useMediaQuery } from "@mantine/hooks";
import { CalendarDays, ChevronDown, Plus } from "lucide-react";
import type { Schemas } from "@/contracts";
import { plainAmount, signedAmount, taipeiToday } from "@/lib/format";
import { formatLedgerMonth } from "@/lib/ledger-month";
import { paymentMethodLabel } from "@/lib/payment-methods";
import { categoryIcon } from "@/lib/category-icons";
import { monthlyChartScale, monthlyChartTickLabel } from "@/lib/monthly-chart";
import { analysisHref, DEFAULT_MONTH_ANALYSIS, DEFAULT_TREND_ANALYSIS, isValidTrendRange, parseAnalysisParams, settleForMonthState, type AnalysisState, type MonthAnalysis, type MonthRange } from "@/lib/analysis-url";
import { analysisRestartVersion, finishAnalysisRestart, isAnalysisRestartPending, subscribeAnalysisRestart } from "@/lib/analysis-restart";
import { MonthSwitcher } from "@/components/month-switcher";
import { CategoryTile } from "@/components/category-tile";
import { InfoTip } from "@/components/info-tip";
import { EXPENSE_BASIS, InvalidPeriodNotice, MonthlySpendingView, useMonthlySpending } from "@/components/monthly-spending-view";

type Analysis = Schemas["Analysis"];
type MonthRow = Analysis["monthly"][number];
type BreakdownItem = Schemas["AnalysisBreakdownItem"];
type BreakdownKind = "category" | "source" | "method";
type Range = MonthRange;

const PRESETS = [3, 6, 12] as const;
const monthWord = (month: string) => `${Number(month.slice(5))} 月`;
const shiftMonth = (month: string, delta: number) => {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year!, value! - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthCount = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5)) - Number(from.slice(5)) + 1;
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
/** 結餘帶正負號，不只靠顏色。 */
const netText = (value: number) => (value > 0 ? `+${plainAmount(value)}` : signedAmount(value));

/** 趨勢的頁面標題（A02）：同一年寫「2026 年 9 月至 10 月」，跨年兩邊都寫年份。 */
function rangeLabel(from: string, to: string) {
  if (from === to) return formatLedgerMonth(from);
  return `${formatLedgerMonth(from)}至 ${from.slice(0, 4) === to.slice(0, 4) ? monthWord(to) : formatLedgerMonth(to)}`;
}

/**
 * 每月支出長條圖（A02）：預設只畫支出，「＋收入」才加上收入；虛線是範圍內的每月平均；
 * 尚未過完的月份（以伺服器 asOf 判定）用斜紋，不和已結束的月份直接比高低。
 */
function MonthlyChart({ months, asOf, average }: { months: MonthRow[]; asOf?: string; average: number }) {
  const [active, setActive] = useState<string | null>(null);
  // 收入通常比支出大一個數量級，共用刻度會把支出壓成一條線；預設只畫支出，需要時再加收入。
  const [showIncome, setShowIncome] = useState(false);
  const scale = monthlyChartScale([...months.flatMap((month) => showIncome ? [month.expense, month.income] : [month.expense]), average]);
  const columns = { gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` };
  const labelStep = months.length <= 6 ? 1 : months.length <= 12 ? 2 : 3;
  const thisMonth = asOf?.slice(0, 7);
  return <figure className="analysis-chart">
    <div className="analysis-chart-tools">
      <Button type="button" size="xs" variant={showIncome ? "light" : "subtle"} color={showIncome ? "ledger" : "gray"} aria-pressed={showIncome} leftSection={<Plus size={14} strokeWidth={1.75} aria-hidden="true" />} onClick={() => setShowIncome(!showIncome)}>收入</Button>
    </div>
    <div className="analysis-chart-plot">
      {scale.ticks.map((value) => <div className={`analysis-chart-grid${value === 0 ? " analysis-chart-zero" : ""}`} key={value} style={{ bottom: `${scale.position(value)}%` }}><span>{monthlyChartTickLabel(value)}</span></div>)}
      <div className="analysis-chart-average" role="img" aria-label={`平均 ${plainAmount(average)}`} style={{ bottom: `${scale.position(average)}%` }}><span aria-hidden="true">平均</span></div>
      <div className="analysis-chart-columns" style={columns} role="group" aria-label="每月支出長條圖，數字也列在各月明細">
        {months.map((month, index) => {
          const unfinished = Boolean(thisMonth && month.month >= thisMonth);
          return <div
            key={month.month} className="analysis-chart-column" tabIndex={0} data-unfinished={unfinished || undefined}
            aria-label={`${formatLedgerMonth(month.month)}：支出 ${signedAmount(month.expense)}${showIncome ? `，收入 ${plainAmount(month.income)}` : ""}${unfinished ? "，月份未結束" : ""}`}
            onPointerEnter={() => setActive(month.month)} onPointerLeave={() => setActive(null)}
            onFocus={() => setActive(month.month)} onBlur={() => setActive(null)} onClick={() => setActive(month.month)}
          >
            <i className={`analysis-bar-expense${month.expense < 0 ? " analysis-bar-negative" : ""}${showIncome ? "" : " analysis-bar-single"}`} style={scale.bar(month.expense)} />
            {showIncome && <i className="analysis-bar-income" style={scale.bar(month.income)} />}
            {active === month.month && <div className={`analysis-tooltip${index < months.length / 3 ? " align-start" : index >= (months.length * 2) / 3 ? " align-end" : ""}`} aria-hidden="true">
              <span>{formatLedgerMonth(month.month)}{unfinished ? "（未結束）" : ""}</span>
              <p><i className="analysis-key-expense" /><strong>{signedAmount(month.expense)}</strong> 支出</p>
              {showIncome && <p><i className="analysis-key-income" /><strong>{plainAmount(month.income)}</strong> 收入</p>}
            </div>}
          </div>;
        })}
      </div>
    </div>
    <div className="analysis-chart-labels" style={columns} aria-hidden="true">
      {months.map((month, index) => <span key={month.month} className={(months.length - 1 - index) % labelStep === 0 ? undefined : "analysis-label-sparse"}>{monthWord(month.month)}</span>)}
    </div>
  </figure>;
}

// 大類的金額已含子類別；展開後列出各子類別，直接記在大類上的寫成「未細分」。
function SubcategoryList({ parent, hrefFor }: { parent: BreakdownItem; hrefFor: (item: Pick<BreakdownItem, "key">) => string | null }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const children = (parent.children ?? []).filter((child) => child.expense !== 0 || child.refunds > 0);
  if (!children.length) return null;
  return <div className="analysis-subcategories">
    <button type="button" className="analysis-subcategories-toggle" aria-expanded={open} aria-controls={listId} aria-label={`展開${parent.label}的子類別`} onClick={() => setOpen(!open)}><ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" /></button>
    <Collapse expanded={open} id={listId}><ul>{children.map((child) => {
      const direct = child.key === parent.key;
      // 直接記在大類上的紀錄無法單獨篩選（篩大類會含子類別），所以不放連結。
      const href = direct ? null : hrefFor(child);
      const label = direct ? `${parent.label}（未細分）` : child.label;
      return <li key={child.key ?? "none"}>
        {href ? <Link className="text-link" href={href}>{label}</Link> : <span>{label}</span>}
        <strong>{signedAmount(child.expense)}</strong>
      </li>;
    })}</ul></Collapse>
  </div>;
}

/** 趨勢的花在哪裡：和單月同一種列（名稱、占比條、占比、金額）；金額已扣退款，不另列消費與退款。 */
function BreakdownList({ items, kind, range }: { items: BreakdownItem[]; kind: BreakdownKind; range: Range }) {
  const shown = items.filter((item) => item.expense !== 0 || item.refunds > 0);
  const total = shown.reduce((sum, item) => sum + Math.max(item.expense, 0), 0);
  const hrefFor = (item: Pick<BreakdownItem, "key">) => {
    if (!item.key || kind === "method") return null;
    const params = new URLSearchParams({ from: `${range.from}-01`, to: lastDay(range.to), recordType: "expense", [kind === "category" ? "categoryId" : "paymentSourceId"]: item.key });
    return `/records?${params}`;
  };
  if (!shown.length) return <p className="analysis-empty-note">這段期間沒有支出。</p>;
  return <ul className="analysis-rows">{shown.map((item) => {
    const label = kind === "method" ? paymentMethodLabel(item.key) : item.label;
    const href = hrefFor(item);
    const share = total > 0 ? Math.round((Math.max(item.expense, 0) / total) * 100) : 0;
    const body = <>
      {kind === "category" && <CategoryTile names={[label]} size="sm" />}
      <span className="analysis-row-name">{label}</span>
      <span className="analysis-bar" aria-hidden="true"><span data-tone={kind === "category" ? categoryIcon([label]).tone : undefined} style={{ width: `${share}%` }} /></span>
      <span className="analysis-row-share">{share}%</span>
      <strong className="analysis-row-amount">{signedAmount(item.expense)}</strong>
    </>;
    return <li key={item.key ?? "none"} className="analysis-row" data-kind="trend">
      {href ? <Link className="analysis-row-main" href={href} aria-label={label}>{body}</Link> : <div className="analysis-row-main">{body}</div>}
      {kind === "category" && item.children && <SubcategoryList parent={item} hrefFor={hrefFor} />}
    </li>;
  })}</ul>;
}

/** 各月明細（A02）：月份、支出、收入、結餘四欄；桌機直接列出，手機收成一列點開才看。 */
function MonthlyDetails({ months, compact }: { months: MonthRow[]; compact: boolean }) {
  const [open, setOpen] = useState(false);
  const tableId = useId();
  const sameYear = months[0]?.month.slice(0, 4) === months.at(-1)?.month.slice(0, 4);
  const table = <div className="analysis-table-wrap" tabIndex={0} role="region" aria-label="各月明細表">
    <Table className="analysis-table" aria-label="各月明細" withRowBorders borderColor="var(--color-line)">
      <Table.Thead><Table.Tr><Table.Th scope="col">月份</Table.Th><Table.Th scope="col">支出</Table.Th><Table.Th scope="col">收入</Table.Th><Table.Th scope="col">結餘</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{months.map((month) => <Table.Tr key={month.month}>
        <Table.Td>{sameYear ? monthWord(month.month) : formatLedgerMonth(month.month)}</Table.Td>
        <Table.Td>{signedAmount(month.expense)}</Table.Td>
        <Table.Td>{plainAmount(month.income)}</Table.Td>
        <Table.Td className={month.net < 0 ? "analysis-negative" : undefined}>{netText(month.net)}</Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table>
  </div>;
  if (compact) return <section className="panel analysis-details" data-open={open || undefined}>
    <button type="button" className="analysis-details-toggle" aria-expanded={open} aria-controls={tableId} onClick={() => setOpen(!open)}>各月明細<ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" /></button>
    <Collapse expanded={open} id={tableId}>{table}</Collapse>
  </section>;
  return <section className="panel analysis-panel analysis-details" aria-labelledby="analysis-details-title">
    <h2 id="analysis-details-title">各月明細</h2>
    {table}
  </section>;
}

/**
 * 趨勢（A02 精簡）：範圍用 3／6／12 個月與「自訂」；一張卡放範圍支出、每月平均、收入、結餘與長條圖（撐滿剩下的高度），
 * 下方是花在哪裡與各月明細。範圍不正確（起訖顛倒、超過 24 個月）時不送出請求，顯示提示與重設；網址由外層統一寫入。
 */
function TrendView({ range, onRangeChange, onReset, onTitle }: { range: Range | null; onRangeChange: (range: Range) => void; onReset: (mode: "month" | "trend") => void; onTitle: (title: string | null) => void }) {
  const readOnly = useReadOnly();
  const compact = useMediaQuery("(max-width: 920px)", false, { getInitialValueInEffect: false });
  const [data, setData] = useState<Analysis | null>(null);
  // 錯誤跟著範圍：重設或換範圍後不沿用上一個範圍的錯誤。
  const rangeKey = range ? `${range.from}:${range.to}` : "";
  const [failure, setFailure] = useState<{ key: string; type: "range" | "load" } | null>(null);
  const error = failure?.key === rangeKey ? failure.type : "";
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<BreakdownKind>("category");
  const [customOpen, setCustomOpen] = useState(false);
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
  const preset = shownRange && shownRange.to === thisMonth ? PRESETS.find((count) => monthCount(shownRange.from, shownRange.to) === count) : undefined;
  const choose = (next: Range) => { setFailure(null); onRangeChange(next); };
  const pickMonth = (field: keyof Range, value: string | null) => {
    if (value && shownRange) choose({ ...shownRange, [field]: value.slice(0, 7) });
  };
  const hasEntries = current?.monthly.some((month) => month.grossExpense > 0 || month.income > 0 || month.refunds > 0);
  // 範圍是趨勢的頁面標題；說明句收進支出的 ⓘ（A02）。
  const title = shownRange && !invalid ? rangeLabel(shownRange.from, shownRange.to) : null;
  useEffect(() => { onTitle(title); }, [title, onTitle]);
  useEffect(() => () => onTitle(null), [onTitle]);
  const pickerProps = { valueFormat: "YYYY年M月", defaultLevel: "year", maxLevel: "year", monthsListFormat: "M月", yearLabelFormat: "YYYY年", ariaLabels: { nextYear: "下一年", previousYear: "上一年" } } as const;
  const average = current && current.monthly.length ? Math.round(current.totals.expense / current.monthly.length) : 0;

  return <>
    <div className="analysis-range">
      <div className="analysis-range-options" role="radiogroup" aria-label="統計範圍">
        <Chip.Group value={customOpen ? "custom" : preset ? String(preset) : null} onChange={(value) => {
          if (value === "custom") { setCustomOpen(true); return; }
          setCustomOpen(false);
          const count = Number(value);
          choose({ from: shiftMonth(thisMonth, 1 - count), to: thisMonth });
        }}>
          {PRESETS.map((count) => <Chip key={count} value={String(count)} type="radio" classNames={{ root: "analysis-chip-root", label: "analysis-chip", iconWrapper: "analysis-chip-check" }}>{count} 個月</Chip>)}
          <Chip value="custom" type="radio" classNames={{ root: "analysis-chip-root", label: "analysis-chip", iconWrapper: "analysis-chip-check" }}><CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />自訂</Chip>
        </Chip.Group>
      </div>
      {customOpen && <div className="analysis-months">
        <MonthPickerInput label="起始月份" aria-label="起始月份" value={shownRange ? `${shownRange.from}-01` : null} onChange={(value) => pickMonth("from", value)} {...pickerProps} />
        <MonthPickerInput label="結束月份" aria-label="結束月份" value={shownRange ? `${shownRange.to}-01` : null} onChange={(value) => pickMonth("to", value)} {...pickerProps} />
      </div>}
    </div>

    {invalid && <InvalidPeriodNotice kind="trend" onReset={onReset} />}
    {error === "load" && <div className="notice-banner" role="alert"><p>目前無法載入分析資料。</p><Button type="button" variant="default" onClick={() => { setFailure(null); setAttempt(attempt + 1); }}>重新載入</Button></div>}
    {!current && !error && !invalid && <section className="panel page-fill" aria-busy="true"><Stack role="status" aria-label="正在載入分析資料"><Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} /></Stack></section>}

    {current && shownRange && <>
      {!hasEntries
        ? <section className="panel page-fill"><LedgerEmpty order={2} title="這段期間還沒有收支" description="換一個範圍，或記下第一筆。" actions={!readOnly && <Button type="button" variant="light" color="ledger" onClick={() => window.dispatchEvent(new Event("ledger:open-entry"))}>記一筆</Button>} /></section>
        : <>
          <section className="panel analysis-trend page-fill" aria-label="趨勢摘要">
            <div className="analysis-trend-figures">
              <div className="analysis-hero-label"><span>支出</span><InfoTip label="支出的說明">{EXPENSE_BASIS}。</InfoTip></div>
              <strong className="analysis-hero-value">{signedAmount(current.totals.expense)}</strong>
              <dl className="analysis-trend-stats">
                <div><dt>每月平均</dt><dd>{signedAmount(average)}</dd></div>
                <div><dt>收入</dt><dd className="income">{plainAmount(current.totals.income)}</dd></div>
                <div><dt>結餘</dt><dd>{netText(current.totals.net)}</dd></div>
              </dl>
            </div>
            <MonthlyChart months={current.monthly} asOf={current.asOf} average={average} />
          </section>

          <div className="card-row analysis-trend-detail">
            <section className="panel analysis-panel analysis-spending" aria-label="花在哪裡">
              <div className="analysis-card-heading">
                <h2>花在哪裡</h2>
                <div className="analysis-card-tools">
                  <SegmentedControl aria-label="支出結構依據" value={kind} onChange={(value) => setKind(value as BreakdownKind)} data={[{ value: "category", label: "分類" }, { value: "source", label: "付款來源" }, { value: "method", label: "付款方式" }]} />
                </div>
              </div>
              {/* 三種依據疊在同一格，高度取最長的那份；切換只換看得到的內容，卡片和旁邊的明細都不會移動。 */}
              <div className="analysis-breakdown-stack">
                {([["category", current.byCategory], ["source", current.byPaymentSource], ["method", current.byPaymentMethod]] as const).map(([option, items]) => <div key={option} className="analysis-breakdown-layer" inert={option !== kind} aria-hidden={option !== kind} data-active={option === kind}>
                  <BreakdownList kind={option} range={shownRange} items={items} />
                </div>)}
              </div>
            </section>
            <MonthlyDetails months={current.monthly} compact={compact} />
          </div>
        </>}
    </>}
  </>;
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
  const [trendTitle, setTrendTitle] = useState<string | null>(null);
  const changeMonth = (next: MonthAnalysis) => setState(next);

  return <main id="main-content" tabIndex={-1} className="page-wrap analysis-page">
    <div className="page-heading analysis-heading">
      {/* 趨勢以統計範圍為標題；口徑說明在支出旁的 ⓘ，頁首不再有說明句（A02）。 */}
      <div><h1>{state.mode === "trend" && trendTitle ? trendTitle : "分析"}</h1></div>
      <div className="analysis-heading-tools">
        {/* 模式切換固定在最右邊（手機在最上面）；月份切換只在單月去向出現，不會推動它。 */}
        {state.mode === "month" && (month
          ? <MonthSwitcher value={month} currentMonth={asOf?.slice(0, 7) ?? month} label="分析月份" onChange={(next) => { if (next) changeMonth({ ...state, month: next }); }} />
          : <Skeleton className="analysis-month-placeholder" height={40} width={220} />)}
        <SegmentedControl aria-label="分析模式" value={mode} onChange={(value) => { if (value !== mode) reset(value as "month" | "trend"); }} data={[{ value: "month", label: "單月" }, { value: "trend", label: "趨勢" }]} />
      </div>
    </div>

    {state.mode === "invalid" && <InvalidPeriodNotice kind={state.kind} onReset={reset} />}
    {state.mode === "month" && <MonthlySpendingView data={spending.data} error={spending.error} state={state} onChange={changeMonth} onRetry={spending.retry} onReset={reset} />}
    {state.mode === "trend" && <TrendView range={state.range} onRangeChange={(range) => setState({ mode: "trend", range })} onReset={reset} onTitle={setTrendTitle} />}
  </main>;
}
