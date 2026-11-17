// N01 單月花費去向的期間規則（規格 3.4）。只處理 YYYY-MM／YYYY-MM-DD 字串，不依賴執行環境時區。
// 「今天」由呼叫端以伺服器時鐘換算成台北日期後傳入（asOf），比較期間與未來日期都只以它為準。

export type MonthState = "past" | "current" | "future";
export type ComparisonBasis = "full_month" | "month_to_date";

export interface DatePeriod {
  from: string;
  to: string;
}

export interface SpendingPeriods {
  month: string;
  asOf: string;
  monthState: MonthState;
  monthPeriod: DatePeriod;
  /** 未來月份沒有比較。 */
  comparison: null | {
    basis: ComparisonBasis;
    current: DatePeriod;
    previous: DatePeriod & { month: string };
  };
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const isMonth = (value: string) => MONTH_PATTERN.test(value);

/** 某一瞬間在 Asia/Taipei 的日期（YYYY-MM-DD）。 */
export function taipeiDate(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

export function shiftMonth(month: string, offset: number): string {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year!, value! - 1 + offset, 1));
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** 該月最後一天的日數（含閏年）。 */
export function daysInMonth(month: string): number {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, value!, 0)).getUTCDate();
}

const dayOf = (month: string, day: number) => `${month}-${String(day).padStart(2, "0")}`;
const fullMonth = (month: string): DatePeriod => ({ from: dayOf(month, 1), to: dayOf(month, daysInMonth(month)) });

/**
 * 依所選月份與台北今天算出整月期間、月份狀態與比較期間：
 * 已過完的月份比上月整月；本月比「上月 1 日至同日」（上月沒有同日時取上月最後一天）；未來月份不比較。
 */
export function spendingPeriods(month: string, asOf: string): SpendingPeriods {
  if (!isMonth(month)) throw new Error(`月份格式不正確：${month}`);
  if (!DATE_PATTERN.test(asOf)) throw new Error(`日期格式不正確：${asOf}`);
  const asOfMonth = asOf.slice(0, 7);
  const monthState: MonthState = month < asOfMonth ? "past" : month === asOfMonth ? "current" : "future";
  const monthPeriod = fullMonth(month);
  const previousMonth = shiftMonth(month, -1);
  if (monthState === "future") return { month, asOf, monthState, monthPeriod, comparison: null };
  if (monthState === "past") {
    return { month, asOf, monthState, monthPeriod, comparison: { basis: "full_month", current: monthPeriod, previous: { month: previousMonth, ...fullMonth(previousMonth) } } };
  }
  const day = Number(asOf.slice(8));
  return {
    month, asOf, monthState, monthPeriod,
    comparison: {
      basis: "month_to_date",
      current: { from: dayOf(month, 1), to: asOf },
      previous: { month: previousMonth, from: dayOf(previousMonth, 1), to: dayOf(previousMonth, Math.min(day, daysInMonth(previousMonth))) },
    },
  };
}

/** 需要讀取的日期期間：整月，加上有比較時的上期期間（兩段可能不相連）。 */
export function spendingQueryPeriods(periods: SpendingPeriods): DatePeriod[] {
  return periods.comparison ? [periods.monthPeriod, { from: periods.comparison.previous.from, to: periods.comparison.previous.to }] : [periods.monthPeriod];
}

export const inPeriod = (date: string, period: DatePeriod) => date >= period.from && date <= period.to;
