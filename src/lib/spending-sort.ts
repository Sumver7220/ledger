/**
 * 花費去向的前端排序與收合（N01 規格 4.2、技術計畫 3.1）。
 *
 * 金額／筆數：先列所選整月有消費或退款事件的組（含淨額 0、負值），再列只有上期的組；各區內依該數字遞減。
 * 增加最多：依同期差額遞減（未來月份不提供）；同差額時本月有事件的組在前。
 * 同值一律以伺服器的穩定分組鍵 key 遞增，結果與資料到達順序無關。
 */
import type { SpendingSort } from "./analysis-url";

export type SortableGroup = {
  key: string;
  month: { expense: number; expenseCount: number };
  difference: number | null;
  inSelectedMonth: boolean;
};

/** 桌機與 Compact（≤ 920px）預設顯示的頂層列數（規格 D6；A02 手機由 3 改 5）。 */
export const VISIBLE_ROWS = { desktop: 8, compact: 5 } as const;

const byKey = (a: SortableGroup, b: SortableGroup) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
const section = (group: SortableGroup) => (group.inSelectedMonth ? 0 : 1);

export function sortSpendingGroups<T extends SortableGroup>(groups: readonly T[], sort: SpendingSort): T[] {
  const compare = (a: T, b: T) => {
    if (sort === "increase") {
      const difference = (b.difference ?? Number.NEGATIVE_INFINITY) - (a.difference ?? Number.NEGATIVE_INFINITY);
      if (difference !== 0 && !Number.isNaN(difference)) return difference;
      return section(a) - section(b) || byKey(a, b);
    }
    const value = (group: T) => (sort === "count" ? group.month.expenseCount : group.month.expense);
    return section(a) - section(b) || value(b) - value(a) || byKey(a, b);
  };
  return [...groups].sort(compare);
}
