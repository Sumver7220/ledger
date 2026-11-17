/**
 * 分析頁網址（N01 技術計畫 3.1）：解析、正規化與產生。
 *
 * - 單月去向：month（省略＝伺服器本月）、by、sort、all；預設值不寫進網址。
 * - 趨勢：fromMonth＋toMonth（舊連結），或 view=trend（伺服器預設近 6 個月）；忽略單月參數。
 * - 呈現選項（by／sort／all／view）不正確只改回預設；日期（month／fromMonth／toMonth）不正確、重複、
 *   顛倒或超過 24 個月時回報 invalid，畫面提示並等使用者重設，不改用替代期間。
 */

export type SpendingBy = "category" | "merchant" | "title";
export type SpendingSort = "amount" | "count" | "increase";
export type MonthRange = { from: string; to: string };

export type MonthAnalysis = { mode: "month"; month: string | null; by: SpendingBy; sort: SpendingSort; all: boolean };
export type TrendAnalysis = { mode: "trend"; range: MonthRange | null };
export type InvalidAnalysis = { mode: "invalid"; kind: "month" | "trend" };
export type AnalysisState = MonthAnalysis | TrendAnalysis | InvalidAnalysis;

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
/** 趨勢範圍上限，與 GET /analysis 相同。 */
export const MAX_TREND_MONTHS = 24;

const BY_VALUES: readonly SpendingBy[] = ["category", "merchant", "title"];
const SORT_VALUES: readonly SpendingSort[] = ["amount", "count", "increase"];

export const DEFAULT_MONTH_ANALYSIS: MonthAnalysis = { mode: "month", month: null, by: "category", sort: "amount", all: false };
export const DEFAULT_TREND_ANALYSIS: TrendAnalysis = { mode: "trend", range: null };

type Params = Pick<URLSearchParams, "getAll" | "has">;

/** 只出現一次的值；沒有或重複時為 undefined／null。 */
function single(params: Params, key: string): string | null | undefined {
  const values = params.getAll(key);
  if (values.length === 0) return undefined;
  return values.length === 1 ? values[0]! : null;
}

const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;

/** 起訖月份都合法、不顛倒且不超過上限。 */
export function isValidTrendRange(range: MonthRange): boolean {
  return MONTH_PATTERN.test(range.from) && MONTH_PATTERN.test(range.to) && range.from <= range.to
    && monthIndex(range.to) - monthIndex(range.from) < MAX_TREND_MONTHS;
}

export function parseAnalysisParams(params: Params): AnalysisState {
  const view = single(params, "view");
  const trend = params.has("fromMonth") || params.has("toMonth") || view === "trend";
  if (trend) {
    if (!params.has("fromMonth") && !params.has("toMonth")) return DEFAULT_TREND_ANALYSIS;
    const from = single(params, "fromMonth");
    const to = single(params, "toMonth");
    if (typeof from !== "string" || typeof to !== "string") return { mode: "invalid", kind: "trend" };
    const range = { from, to };
    return isValidTrendRange(range) ? { mode: "trend", range } : { mode: "invalid", kind: "trend" };
  }
  const month = single(params, "month");
  if (month === null || (typeof month === "string" && !MONTH_PATTERN.test(month))) return { mode: "invalid", kind: "month" };
  const by = single(params, "by");
  const sort = single(params, "sort");
  return {
    mode: "month",
    month: month ?? null,
    by: BY_VALUES.includes(by as SpendingBy) ? by as SpendingBy : "category",
    sort: SORT_VALUES.includes(sort as SpendingSort) ? sort as SpendingSort : "amount",
    all: single(params, "all") === "1",
  };
}

/** 狀態對應的網址；invalid 沒有正規化網址（保留原網址讓使用者看得到問題），回傳 null。 */
export function analysisHref(state: AnalysisState): string | null {
  const params = new URLSearchParams();
  if (state.mode === "invalid") return null;
  if (state.mode === "trend") {
    if (state.range) { params.set("fromMonth", state.range.from); params.set("toMonth", state.range.to); }
    else params.set("view", "trend");
  } else {
    if (state.month) params.set("month", state.month);
    if (state.by !== "category") params.set("by", state.by);
    if (state.sort !== "amount") params.set("sort", state.sort);
    if (state.all) params.set("all", "1");
  }
  const query = params.toString();
  return query ? `/analysis?${query}` : "/analysis";
}

/** 未來月份沒有同期比較，「增加最多」改回金額。 */
export function settleForMonthState(state: MonthAnalysis, monthState: "past" | "current" | "future"): MonthAnalysis {
  return monthState === "future" && state.sort === "increase" ? { ...state, sort: "amount" } : state;
}
