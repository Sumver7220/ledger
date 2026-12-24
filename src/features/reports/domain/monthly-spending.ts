import { inPeriod, type SpendingPeriods } from "./spending-periods";
import { changePercent, roundPercent } from "./change-percent";

// N01 單月花費去向的計算規則（規格第 3 節、技術計畫 2.3）。
// 輸入是伺服器已讀出的消費／退款事件；商家與項目的分組鍵（canonical）與顯示寫法都已在 SQL 正規化，
// 這裡不再 trim／lower，只依 canonical 值分組。

export type SpendingMode = "category" | "merchant" | "title";
export const SPENDING_MODES: readonly SpendingMode[] = ["category", "merchant", "title"];

export interface SpendingEvent {
  /** expense：消費交易（一般支出、代墊付款自身金額、他人代付），依交易日期；refund：退款，依退款日期、以 selfAmount 計。 */
  type: "expense" | "refund";
  date: string;
  amount: number;
  /** 交易（或退款的原消費）所記分類；parentId 為空表示本身就是大類。 */
  category: { id: string; name: string; parentId: string | null; parentName: string | null };
  /** canonical：SQL lower(btrim(…))；null 或空字串都是未填商家。label：SQL btrim(…)，保留大小寫與內部空白。 */
  merchant: { canonical: string | null; label: string | null };
  title: { canonical: string; label: string };
  /** 消費本身或退款原消費的排序資訊，供顯示名稱 tie-break：日期、建立時間（可字典序比較的 UTC 字串）、識別。 */
  source: { date: string; createdAt: string; id: string };
}

export interface SpendingTotals {
  grossExpense: number;
  refunds: number;
  expense: number;
  expenseCount: number;
  refundCount: number;
}

export interface SpendingFilter {
  categoryId?: string;
  categoryScope?: "direct";
  merchant?: string;
  noMerchant?: "1";
  title?: string;
}

export interface SpendingGroup {
  key: string;
  label: string;
  filter: SpendingFilter;
  month: SpendingTotals;
  comparisonCurrent: number | null;
  comparisonPrevious: number | null;
  difference: number | null;
  inSelectedMonth: boolean;
  previousOnly: boolean;
  share: number | null;
  children?: SpendingGroup[];
}

export type PreviousState = "positive" | "zero" | "negative" | "no_records";

export interface MonthlySpending {
  month: string;
  asOf: string;
  monthState: SpendingPeriods["monthState"];
  monthPeriod: { from: string; to: string };
  includesFutureDated: boolean;
  totals: SpendingTotals;
  comparison: null | {
    basis: "full_month" | "month_to_date";
    current: { from: string; to: string; totals: SpendingTotals };
    previous: { month: string; from: string; to: string; totals: SpendingTotals };
    difference: number;
    changePercent: number | null;
    previousState: PreviousState;
  };
  shareAvailable: Partial<Record<SpendingMode, boolean>>;
  groups: Partial<Record<SpendingMode, SpendingGroup[]>>;
}

const emptyTotals = (): SpendingTotals => ({ grossExpense: 0, refunds: 0, expense: 0, expenseCount: 0, refundCount: 0 });

function addEvent(totals: SpendingTotals, event: SpendingEvent) {
  if (event.type === "expense") {
    totals.grossExpense += event.amount;
    totals.expense += event.amount;
    totals.expenseCount += 1;
  } else {
    totals.refunds += event.amount;
    totals.expense -= event.amount;
    totals.refundCount += 1;
  }
}

export function previousState(totals: SpendingTotals): PreviousState {
  if (totals.expenseCount === 0 && totals.refundCount === 0) return "no_records";
  return totals.expense > 0 ? "positive" : totals.expense === 0 ? "zero" : "negative";
}

// 顯示名稱的候選：0 所選月的消費 → 1 上期比較期間的消費 → 2 退款原消費；同層取日期、建立時間、識別最大者。
type LabelCandidate = { tier: number; source: SpendingEvent["source"]; label: string };
function betterLabel(current: LabelCandidate | null, next: LabelCandidate): LabelCandidate {
  if (!current) return next;
  if (next.tier !== current.tier) return next.tier < current.tier ? next : current;
  const a = next.source;
  const b = current.source;
  if (a.date !== b.date) return a.date > b.date ? next : current;
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? next : current;
  return a.id > b.id ? next : current;
}

interface Accumulator {
  key: string;
  label: string | null;
  labelCandidate: LabelCandidate | null;
  filter: SpendingFilter;
  month: SpendingTotals;
  current: number;
  previous: number;
  previousEvents: number;
  children?: Map<string, Accumulator>;
}

const accumulator = (key: string, filter: SpendingFilter, label: string | null): Accumulator => ({
  key, label, labelCandidate: null, filter, month: emptyTotals(), current: 0, previous: 0, previousEvents: 0,
});

function entry(map: Map<string, Accumulator>, key: string, make: () => Accumulator) {
  let value = map.get(key);
  if (!value) {
    value = make();
    map.set(key, value);
  }
  return value;
}

interface Placement {
  inMonth: boolean;
  inCurrent: boolean;
  inPrevious: boolean;
  labelTier: number;
}

function record(target: Accumulator, event: SpendingEvent, placement: Placement, label?: string) {
  const signed = event.type === "expense" ? event.amount : -event.amount;
  if (placement.inMonth) addEvent(target.month, event);
  if (placement.inCurrent) target.current += signed;
  if (placement.inPrevious) {
    target.previous += signed;
    target.previousEvents += 1;
  }
  if (label !== undefined) target.labelCandidate = betterLabel(target.labelCandidate, { tier: placement.labelTier, source: event.source, label });
}

function categoryGroup(map: Map<string, Accumulator>, event: SpendingEvent, placement: Placement) {
  const { id, name, parentId, parentName } = event.category;
  const topId = parentId ?? id;
  const topName = parentId ? (parentName ?? name) : name;
  const top = entry(map, topId, () => accumulator(`category:${topId}`, { categoryId: topId }, topName));
  record(top, event, placement);
  top.children ??= new Map();
  const child = parentId
    ? entry(top.children, id, () => accumulator(`category:${id}`, { categoryId: id }, name))
    : entry(top.children, `${topId}:direct`, () => accumulator(`category:${topId}:direct`, { categoryId: topId, categoryScope: "direct" }, `${topName}（未細分）`));
  record(child, event, placement);
}

function merchantGroup(map: Map<string, Accumulator>, event: SpendingEvent, placement: Placement) {
  const canonical = event.merchant.canonical;
  if (canonical === null || canonical === "") {
    record(entry(map, "missing", () => accumulator("merchant:missing", { noMerchant: "1" }, "未填商家")), event, placement);
    return;
  }
  const group = entry(map, `value:${canonical}`, () => accumulator(`merchant:value:${canonical}`, {}, null));
  record(group, event, placement, event.merchant.label ?? canonical);
}

function titleGroup(map: Map<string, Accumulator>, event: SpendingEvent, placement: Placement) {
  const canonical = event.title.canonical;
  const group = entry(map, canonical, () => accumulator(`title:value:${canonical}`, {}, null));
  record(group, event, placement, event.title.label);
}

/** 預設排序：所選整月有事件的組在前，再依整月淨額遞減、key 遞增（字碼序，與語系無關）。 */
export function compareSpendingGroups(a: SpendingGroup, b: SpendingGroup): number {
  if (a.inSelectedMonth !== b.inSelectedMonth) return a.inSelectedMonth ? -1 : 1;
  if (a.month.expense !== b.month.expense) return b.month.expense - a.month.expense;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function output(value: Accumulator, mode: SpendingMode, hasComparison: boolean): SpendingGroup {
  const label = value.label ?? value.labelCandidate!.label;
  const filter: SpendingFilter = mode === "merchant" && !value.filter.noMerchant ? { merchant: label } : mode === "title" ? { title: label } : value.filter;
  const inSelectedMonth = value.month.expenseCount + value.month.refundCount > 0;
  const group: SpendingGroup = {
    key: value.key,
    label,
    filter,
    month: value.month,
    comparisonCurrent: hasComparison ? value.current : null,
    comparisonPrevious: hasComparison ? value.previous : null,
    difference: hasComparison ? value.current - value.previous : null,
    inSelectedMonth,
    previousOnly: !inSelectedMonth && value.previousEvents > 0,
    share: null,
  };
  if (value.children) {
    const children = [...value.children.values()];
    // 只有真的用到子類別時才拆解；全部直接記在大類上就省略 children。
    if (children.some((child) => !child.filter.categoryScope)) {
      group.children = children.map((child) => output(child, mode, hasComparison)).sort(compareSpendingGroups);
    }
  }
  return group;
}

/**
 * 依期間與事件計算單月花費去向。事件可含查詢期間外的資料，會依日期自行過濾；
 * 只出現在本月上期比較期間以外、又不在整月內的事件（例如上月 16 日之後）不形成分組。
 */
export function monthlySpending(periods: SpendingPeriods, events: readonly SpendingEvent[], modes: readonly SpendingMode[] = SPENDING_MODES): MonthlySpending {
  const comparison = periods.comparison;
  const totals = emptyTotals();
  const currentTotals = emptyTotals();
  const previousTotals = emptyTotals();
  const maps: Record<SpendingMode, Map<string, Accumulator>> = { category: new Map(), merchant: new Map(), title: new Map() };
  let includesFutureDated = false;

  for (const event of events) {
    const inMonth = inPeriod(event.date, periods.monthPeriod);
    const inCurrent = comparison !== null && inPeriod(event.date, comparison.current);
    const inPrevious = comparison !== null && inPeriod(event.date, comparison.previous);
    if (!inMonth && !inPrevious) continue;
    if (inMonth) {
      addEvent(totals, event);
      if (event.date > periods.asOf) includesFutureDated = true;
    }
    if (inCurrent) addEvent(currentTotals, event);
    if (inPrevious) addEvent(previousTotals, event);
    const placement: Placement = { inMonth, inCurrent, inPrevious, labelTier: event.type === "refund" ? 2 : inMonth ? 0 : 1 };
    if (modes.includes("category")) categoryGroup(maps.category, event, placement);
    if (modes.includes("merchant")) merchantGroup(maps.merchant, event, placement);
    if (modes.includes("title")) titleGroup(maps.title, event, placement);
  }

  const shareAvailable: MonthlySpending["shareAvailable"] = {};
  const groups: MonthlySpending["groups"] = {};
  for (const mode of SPENDING_MODES) {
    if (!modes.includes(mode)) continue;
    const list = [...maps[mode].values()].map((value) => output(value, mode, comparison !== null)).sort(compareSpendingGroups);
    // 占比：月淨額 > 0 且頂層沒有負淨額列；分母為完整整月淨額。子列不提供。
    const available = totals.expense > 0 && list.every((group) => group.month.expense >= 0);
    if (available) for (const group of list) group.share = roundPercent((group.month.expense / totals.expense) * 100);
    shareAvailable[mode] = available;
    groups[mode] = list;
  }

  return {
    month: periods.month,
    asOf: periods.asOf,
    monthState: periods.monthState,
    monthPeriod: periods.monthPeriod,
    includesFutureDated,
    totals,
    comparison: comparison && {
      basis: comparison.basis,
      current: { ...comparison.current, totals: currentTotals },
      previous: { ...comparison.previous, totals: previousTotals },
      difference: currentTotals.expense - previousTotals.expense,
      changePercent: changePercent(currentTotals.expense, previousTotals.expense),
      previousState: previousState(previousTotals),
    },
    shareAvailable,
    groups,
  };
}
