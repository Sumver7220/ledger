import { describe, expect, it } from "vitest";
import { compareSpendingGroups, monthlySpending, type SpendingEvent, type SpendingGroup } from "../../src/features/reports/domain/monthly-spending";
import { spendingPeriods } from "../../src/features/reports/domain/spending-periods";

const FOOD = { id: "c-food", name: "餐飲", parentId: null, parentName: null };
const BREAKFAST = { id: "c-breakfast", name: "早餐", parentId: "c-food", parentName: "餐飲" };
const SHOP = { id: "c-shop", name: "購物", parentId: null, parentName: null };

let sequence = 0;
type EventInput = Partial<Omit<SpendingEvent, "merchant" | "title">> & { merchant?: string | null; title?: string; createdAt?: string };
function event(input: EventInput): SpendingEvent {
  sequence += 1;
  const title = input.title ?? `項目${sequence}`;
  const merchant = input.merchant ?? null;
  // 測試直接給 canonical：分組鍵只依 SQL 結果，這裡不重做正規化。
  const canonical = merchant === null ? null : merchant.trim().toLowerCase();
  const date = input.date ?? "2026-11-03";
  return {
    type: input.type ?? "expense",
    date,
    amount: input.amount ?? 100,
    category: input.category ?? FOOD,
    merchant: { canonical, label: merchant === null ? null : merchant.trim() },
    title: { canonical: title.trim().toLowerCase(), label: title.trim() },
    source: input.source ?? { date, createdAt: input.createdAt ?? `2026-11-15T00:00:00.${String(sequence).padStart(6, "0")}Z`, id: `t-${String(sequence).padStart(4, "0")}` },
  };
}

const NOV_15 = spendingPeriods("2026-11", "2026-11-15");
const sum = (groups: SpendingGroup[], pick: (group: SpendingGroup) => number | null) => groups.reduce((total, group) => total + (pick(group) ?? 0), 0);

describe("monthlySpending 加總與分組", () => {
  const events = [
    event({ amount: 180, title: "便當", merchant: "全聯", date: "2026-11-03" }),
    event({ amount: 60, title: "蛋餅", category: BREAKFAST, date: "2026-11-04" }),
    event({ amount: 1_000, title: "外套", merchant: "Uniqlo", category: SHOP, date: "2026-11-08" }),
    event({ amount: 300, title: "聚餐", date: "2026-11-09" }),
    event({ type: "refund", amount: 400, title: "外套", merchant: "Uniqlo", category: SHOP, date: "2026-11-14" }),
    event({ type: "refund", amount: 0, title: "聚餐", date: "2026-11-12" }),
    event({ amount: 70, title: "早餐", category: BREAKFAST, date: "2026-10-05" }),
  ];
  const result = monthlySpending(NOV_15, events);

  it("三種模式的列淨額、消費筆數、退款筆數各自加總等於整月", () => {
    expect(result.totals).toEqual({ grossExpense: 1_540, refunds: 400, expense: 1_140, expenseCount: 4, refundCount: 2 });
    for (const mode of ["category", "merchant", "title"] as const) {
      const groups = result.groups[mode]!;
      expect(sum(groups, (group) => group.month.expense)).toBe(result.totals.expense);
      expect(sum(groups, (group) => group.month.expenseCount)).toBe(result.totals.expenseCount);
      expect(sum(groups, (group) => group.month.refundCount)).toBe(result.totals.refundCount);
      expect(sum(groups, (group) => group.comparisonCurrent)).toBe(result.comparison!.current.totals.expense);
      expect(sum(groups, (group) => group.comparisonPrevious)).toBe(result.comparison!.previous.totals.expense);
    }
  });

  it("子類與大類未細分互斥拆解父列，不重複加總", () => {
    const food = result.groups.category!.find((group) => group.key === "category:c-food")!;
    expect(food.month).toEqual({ grossExpense: 540, refunds: 0, expense: 540, expenseCount: 3, refundCount: 1 });
    expect(food.children!.map((child) => [child.key, child.label, child.month.expense, child.filter])).toEqual([
      ["category:c-food:direct", "餐飲（未細分）", 480, { categoryId: "c-food", categoryScope: "direct" }],
      ["category:c-breakfast", "早餐", 60, { categoryId: "c-breakfast" }],
    ]);
    expect(sum(food.children!, (child) => child.month.expenseCount)).toBe(food.month.expenseCount);
    expect(food.children!.every((child) => child.share === null)).toBe(true);
    expect(food.filter).toEqual({ categoryId: "c-food" });
  });

  it("全部直接記在大類上時不列 children", () => {
    const shop = result.groups.category!.find((group) => group.key === "category:c-shop")!;
    expect(shop.children).toBeUndefined();
  });

  it("selfAmount＝0 的退款仍算退款事件與本月有紀錄", () => {
    const party = result.groups.title!.find((group) => group.label === "聚餐")!;
    expect(party.month).toEqual({ grossExpense: 300, refunds: 0, expense: 300, expenseCount: 1, refundCount: 1 });
  });

  it("空商家、代墊與他人代付歸入未填商家，下鑽為 noMerchant", () => {
    const missing = result.groups.merchant!.find((group) => group.key === "merchant:missing")!;
    expect(missing.label).toBe("未填商家");
    expect(missing.filter).toEqual({ noMerchant: "1" });
    expect(missing.month.expenseCount).toBe(2);
  });
});

describe("跨月退款與只有上期的組", () => {
  it("10 月消費、11 月退款：11 月該列消費筆數 0、淨額為負；10 月不受影響", () => {
    const events = [
      event({ amount: 1_000, title: "外套", category: SHOP, date: "2026-10-20" }),
      event({ type: "refund", amount: 600, title: "外套", category: SHOP, date: "2026-11-05", source: { date: "2026-10-20", createdAt: "2026-10-20T00:00:00.000000Z", id: "t-coat" } }),
    ];
    const november = monthlySpending(NOV_15, events);
    expect(november.groups.category).toEqual([expect.objectContaining({
      key: "category:c-shop", month: { grossExpense: 0, refunds: 600, expense: -600, expenseCount: 0, refundCount: 1 },
      comparisonCurrent: -600, comparisonPrevious: 0, difference: -600, inSelectedMonth: true, previousOnly: false, share: null,
    })]);
    expect(november.shareAvailable).toEqual({ category: false, merchant: false, title: false });
    const october = monthlySpending(spendingPeriods("2026-10", "2026-11-15"), events);
    expect(october.groups.category![0]!.month).toEqual({ grossExpense: 1_000, refunds: 0, expense: 1_000, expenseCount: 1, refundCount: 0 });
  });

  it("只有上期有的組列在後段，整月與本期同期皆為 0", () => {
    const result = monthlySpending(NOV_15, [
      event({ amount: 500, title: "外套", category: SHOP, date: "2026-10-05" }),
      event({ amount: 100, title: "便當", date: "2026-11-03" }),
    ]);
    expect(result.groups.category!.map((group) => [group.key, group.month.expense, group.comparisonCurrent, group.comparisonPrevious, group.difference, group.inSelectedMonth, group.previousOnly])).toEqual([
      ["category:c-food", 100, 100, 0, 100, true, false],
      ["category:c-shop", 0, 0, 500, -500, false, true],
    ]);
  });

  it("上月比較期間以外的日期（10/16 之後）不形成分組、不進任何數字", () => {
    const result = monthlySpending(NOV_15, [event({ amount: 70, title: "便當三", date: "2026-10-16" })]);
    expect(result.groups.category).toEqual([]);
    expect(result.comparison!.previous.totals.expenseCount).toBe(0);
    expect(result.comparison!.previousState).toBe("no_records");
  });
});

describe("未來日期", () => {
  it("今天之後的消費與退款進整月、不進本期同期", () => {
    const result = monthlySpending(NOV_15, [
      event({ amount: 1_000, title: "大衣", category: SHOP, date: "2026-11-05" }),
      event({ type: "refund", amount: 300, title: "大衣", category: SHOP, date: "2026-11-20" }),
      event({ amount: 500, title: "聚會", date: "2026-11-20" }),
    ]);
    expect(result.includesFutureDated).toBe(true);
    expect(result.totals.expense).toBe(1_200);
    expect(result.comparison!.current.totals.expense).toBe(1_000);
    const food = result.groups.category!.find((group) => group.key === "category:c-food")!;
    expect([food.month.expense, food.comparisonCurrent]).toEqual([500, 0]);
  });

  it("未來月份沒有比較，列的比較欄為 null", () => {
    const result = monthlySpending(spendingPeriods("2026-12", "2026-11-15"), [event({ amount: 8_000, date: "2026-12-05" })]);
    expect(result.comparison).toBeNull();
    expect(result.includesFutureDated).toBe(true);
    const [group] = result.groups.category!;
    expect([group!.comparisonCurrent, group!.comparisonPrevious, group!.difference]).toEqual([null, null, null]);
  });

  it("已過完的月份不會標示未來日期", () => {
    const result = monthlySpending(spendingPeriods("2026-10", "2026-11-15"), [event({ date: "2026-10-31" })]);
    expect(result.includesFutureDated).toBe(false);
  });
});

describe("上期狀態與百分比", () => {
  const compare = (events: SpendingEvent[]) => monthlySpending(NOV_15, [...events, event({ amount: 100, date: "2026-11-03" })]).comparison!;

  it("正值：提供四捨五入的百分比", () => {
    const comparison = compare([event({ amount: 150, date: "2026-10-10" })]);
    expect([comparison.previousState, comparison.difference, comparison.changePercent]).toEqual(["positive", -50, -33]);
  });

  it("有消費但全數退款為 0：不提供百分比", () => {
    const comparison = compare([event({ amount: 500, date: "2026-10-05" }), event({ type: "refund", amount: 500, date: "2026-10-10" })]);
    expect([comparison.previousState, comparison.changePercent]).toEqual(["zero", null]);
  });

  it("退款多於消費為負值：不提供百分比", () => {
    const comparison = compare([event({ type: "refund", amount: 400, date: "2026-10-05" })]);
    expect([comparison.previousState, comparison.previous.totals.expense, comparison.difference, comparison.changePercent]).toEqual(["negative", -400, 500, null]);
  });

  it("只有 selfAmount＝0 的退款不是無紀錄", () => {
    expect(compare([event({ type: "refund", amount: 0, date: "2026-10-05" })]).previousState).toBe("zero");
  });

  it("沒有任何事件才是無紀錄", () => {
    expect(compare([]).previousState).toBe("no_records");
  });

  // 第 18.2 節 C1：與既有 /analysis 相同的 Math.round（半值往正方向），不做正負對稱。
  it.each([
    [400, 410, 3],
    [400, 390, -2],
    [200, 201, 1],
    [200, 199, 0],
    [40, 29, -28],
  ])("上期 %i、本期 %i：百分比 %i（與既有分析同一運算式）", (previous, current, expected) => {
    const result = monthlySpending(spendingPeriods("2026-10", "2026-11-15"), [
      event({ amount: previous, date: "2026-09-10" }),
      event({ amount: current, date: "2026-10-10" }),
    ]).comparison!;
    expect(Object.is(result.changePercent, expected)).toBe(true);
  });
});

describe("占比", () => {
  it("月淨額 > 0 且頂層無負組：分母為整月淨額，0 額列為 0%", () => {
    const result = monthlySpending(NOV_15, [
      event({ amount: 500, category: SHOP, date: "2026-11-05" }),
      event({ amount: 240, date: "2026-11-03" }),
      event({ amount: 40, category: { id: "c-misc", name: "雜項", parentId: null, parentName: null }, date: "2026-11-06" }),
      event({ amount: 300, category: { id: "c-gift", name: "禮物", parentId: null, parentName: null }, date: "2026-10-03" }),
    ]);
    expect(result.shareAvailable.category).toBe(true);
    expect(result.groups.category!.map((group) => group.share)).toEqual([64, 31, 5, 0]);
  });

  it("有負組或整月淨額 ≤ 0：該模式全部為 null", () => {
    const result = monthlySpending(NOV_15, [
      event({ amount: 1_000, date: "2026-11-03" }),
      event({ type: "refund", amount: 600, category: SHOP, title: "外套", date: "2026-11-05" }),
    ]);
    expect(result.shareAvailable).toEqual({ category: false, merchant: true, title: false });
    expect(result.groups.category!.every((group) => group.share === null)).toBe(true);
    expect(result.groups.merchant!.map((group) => group.share)).toEqual([100]);
    const zero = monthlySpending(NOV_15, [event({ amount: 100 }), event({ type: "refund", amount: 100 })]);
    expect(zero.shareAvailable.category).toBe(false);
  });
});

describe("商家／項目的分組鍵與顯示名稱", () => {
  it("依 canonical 分組；真實名稱 none／missing 不與未填商家撞鍵；空字串也是未填", () => {
    const result = monthlySpending(NOV_15, [
      event({ merchant: "missing" }),
      event({ merchant: "none" }),
      event({ merchant: "" }),
      event({ merchant: null }),
    ], ["merchant"]);
    expect(result.groups.merchant!.map((group) => group.key).sort()).toEqual(["merchant:missing", "merchant:value:missing", "merchant:value:none"]);
    expect(result.groups.merchant!.find((group) => group.key === "merchant:value:missing")!.filter).toEqual({ merchant: "missing" });
  });

  it("顯示名稱取所選月最近一筆；同日依建立時間、再依識別遞減", () => {
    const result = monthlySpending(NOV_15, [
      event({ merchant: "UBER", date: "2026-11-06", createdAt: "2026-11-06T09:00:00.000000Z" }),
      event({ merchant: "Uber", date: "2026-11-07", createdAt: "2026-11-07T08:00:00.000000Z" }),
      event({ merchant: "uber", date: "2026-11-07", createdAt: "2026-11-07T09:00:00.000000Z" }),
      event({ merchant: "uBer", date: "2026-10-09" }),
    ], ["merchant"]);
    expect(result.groups.merchant!.map((group) => [group.key, group.label, group.filter])).toEqual([["merchant:value:uber", "uber", { merchant: "uber" }]]);
    const tie = monthlySpending(NOV_15, [
      event({ title: "Coffee", source: { date: "2026-11-05", createdAt: "2026-11-05T00:00:00.000000Z", id: "t-b" }, date: "2026-11-05" }),
      event({ title: "COFFEE", source: { date: "2026-11-05", createdAt: "2026-11-05T00:00:00.000000Z", id: "t-a" }, date: "2026-11-05" }),
    ], ["title"]);
    expect(tie.groups.title![0]!.label).toBe("Coffee");
  });

  it("所選月沒有消費時取上期比較期間，再沒有才取退款原消費", () => {
    // 退款原消費（10/30）比上期消費（10/3）新，仍以上期消費的寫法為準。
    const previousFirst = monthlySpending(NOV_15, [
      event({ title: "Coat", date: "2026-10-03" }),
      event({ type: "refund", title: "COAT", date: "2026-11-05", source: { date: "2026-10-30", createdAt: "2026-10-30T00:00:00.000000Z", id: "t-z" } }),
    ], ["title"]);
    expect(previousFirst.groups.title!.map((group) => group.label)).toEqual(["Coat"]);
    // 所選月的消費（即使在今天之後）優先於上期。
    const monthFirst = monthlySpending(NOV_15, [
      event({ title: "Coat", date: "2026-10-03" }),
      event({ title: "coat", date: "2026-11-20" }),
    ], ["title"]);
    expect(monthFirst.groups.title!.map((group) => group.label)).toEqual(["coat"]);
    const onlyRefund = monthlySpending(NOV_15, [
      event({ type: "refund", title: "Coat", date: "2026-11-05", source: { date: "2026-09-30", createdAt: "2026-09-30T00:00:00.000000Z", id: "t-y" } }),
    ], ["title"]);
    expect(onlyRefund.groups.title!.map((group) => [group.label, group.filter])).toEqual([["Coat", { title: "Coat" }]]);
  });
});

describe("排序與要求的模式", () => {
  it("本月有事件的組在前、整月淨額遞減、key 遞增；只回傳要求的模式", () => {
    const result = monthlySpending(NOV_15, [
      event({ amount: 100, merchant: "b", date: "2026-11-03" }),
      event({ amount: 100, merchant: "a", date: "2026-11-03" }),
      event({ amount: 0 + 50, merchant: "c", date: "2026-11-03" }),
      event({ type: "refund", amount: 80, merchant: "d", date: "2026-11-03" }),
      event({ amount: 900, merchant: "e", date: "2026-10-03" }),
    ], ["merchant"]);
    expect(Object.keys(result.groups)).toEqual(["merchant"]);
    expect(Object.keys(result.shareAvailable)).toEqual(["merchant"]);
    expect(result.groups.merchant!.map((group) => group.label)).toEqual(["a", "b", "c", "d", "e"]);
    const sorted = [...result.groups.merchant!].reverse().sort(compareSpendingGroups);
    expect(sorted.map((group) => group.key)).toEqual(result.groups.merchant!.map((group) => group.key));
  });
});
