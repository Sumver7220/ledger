import { describe, expect, it } from "vitest";
import { sortSpendingGroups, type SortableGroup } from "../../src/features/reports/ui/spending-sort";

const group = (key: string, expense: number, expenseCount: number, difference: number | null, inSelectedMonth = true): SortableGroup =>
  ({ key, month: { expense, expenseCount }, difference, inSelectedMonth });
const keys = (groups: SortableGroup[]) => groups.map((item) => item.key);

describe("花費去向排序", () => {
  const groups = [
    group("c:prev-big", 0, 0, -5000, false),
    group("c:food", 7820, 21, 1240),
    group("c:refund-only", -300, 0, -300),
    group("c:zero", 0, 2, 0),
    group("c:travel", 3100, 9, -300),
    group("c:prev-small", 0, 0, -100, false),
  ];

  it("金額：本月有事件的組在前（含負淨額與 0 額），上期才有的組在後", () => {
    expect(keys(sortSpendingGroups(groups, "amount"))).toEqual(["c:food", "c:travel", "c:zero", "c:refund-only", "c:prev-big", "c:prev-small"]);
  });

  it("筆數：依消費筆數，退款列仍在上期組之前", () => {
    expect(keys(sortSpendingGroups(groups, "count"))).toEqual(["c:food", "c:travel", "c:zero", "c:refund-only", "c:prev-big", "c:prev-small"]);
  });

  it("增加最多：依同期差額遞減；同差額本月組在前、再依 key", () => {
    expect(keys(sortSpendingGroups(groups, "increase"))).toEqual(["c:food", "c:zero", "c:prev-small", "c:refund-only", "c:travel", "c:prev-big"]);
  });

  it("同值以 key 遞增，與輸入順序無關；不修改原陣列", () => {
    const tied = [group("b", 100, 1, 0), group("a", 100, 1, 0), group("c", 100, 1, 0)];
    expect(keys(sortSpendingGroups(tied, "amount"))).toEqual(["a", "b", "c"]);
    expect(keys(sortSpendingGroups([...tied].reverse(), "count"))).toEqual(["a", "b", "c"]);
    expect(keys(tied)).toEqual(["b", "a", "c"]);
  });

  it("沒有差額（未來月份）時增加最多不會丟掉列", () => {
    const future = [group("b", 10, 1, null), group("a", 20, 1, null)];
    expect(keys(sortSpendingGroups(future, "increase"))).toEqual(["a", "b"]);
  });

  it("退款負淨額列在前 3 列內，不被上期才有的組擠出", () => {
    const rows = [group("p1", 0, 0, -900, false), group("p2", 0, 0, -800, false), group("r", -300, 0, -300), group("p3", 0, 0, -700, false)];
    expect(keys(sortSpendingGroups(rows, "amount")).slice(0, 3)).toContain("r");
  });
});
