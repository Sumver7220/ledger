import { jsonError, monthRange } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { refundMonth } from "@/features/transactions/domain/refund-balance";
import { currentTaipeiDate } from "@/shared/server/clock";
import { ledgerTotals } from "@/features/reports/domain/ledger-totals";
import { changePercent } from "@/features/reports/domain/change-percent";

type Breakdown = { key: string | null; label: string; grossExpense: number; refunds: number; expense: number };
type CategoryBreakdown = Breakdown & { childMap?: Map<string, Breakdown> };
type CategoryInfo = { name: string; parentId: string | null; parent: { name: string } | null } | null;
const categorySelect = { select: { name: true, parentId: true, parent: { select: { name: true } } } } as const;
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

function shiftMonth(month: string, offset: number) {
  const [year, value] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year!, value! - 1 + offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function rangeDescription(fromMonth: string, toMonth: string) {
  return `${fromMonth.slice(0, 4)} 年 ${Number(fromMonth.slice(5))} 月至 ${toMonth.slice(0, 4)} 年 ${Number(toMonth.slice(5))} 月，已記帳收支；不含往來本金`;
}

function item(map: Map<string, Breakdown>, key: string | null, label: string) {
  const mapKey = key ?? "__null__";
  let entry = map.get(mapKey);
  if (!entry) {
    entry = { key, label, grossExpense: 0, refunds: 0, expense: 0 };
    map.set(mapKey, entry);
  }
  return entry;
}

// 子類別的金額併入大類；大類底下再依實際分類記一份，供分析頁展開。
function categoryEntries(map: Map<string, CategoryBreakdown>, categoryId: string | null, category: CategoryInfo): Breakdown[] {
  const top: CategoryBreakdown = item(map, category?.parentId ?? categoryId, category ? category.parent?.name ?? category.name : "未分類");
  top.childMap ??= new Map();
  return [top, item(top.childMap, categoryId, category?.name ?? "未分類")];
}

function withExpense(breakdown: Breakdown) {
  breakdown.expense = breakdown.grossExpense - breakdown.refunds;
}

const byExpense = (a: Breakdown, b: Breakdown) => b.expense - a.expense || a.label.localeCompare(b.label);

// 只有真的用到子類別時才列 children；全部都直接記在大類上就省略。
function categoryOutput({ childMap, ...entry }: CategoryBreakdown) {
  const children = [...(childMap?.values() ?? [])];
  return children.some((child) => child.key !== entry.key) ? { ...entry, children: children.sort(byExpense) } : entry;
}

export const GET = withLedger(async (request, context) => {
  const params = new URL(request.url).searchParams;
  // asOf：伺服器台北今天（N01），趨勢判定結束月份是否已過完以此為準；原本的預設月份與數字口徑不變。
  const asOf = currentTaipeiDate();
  const today = asOf.slice(0, 7);
  const toMonth = params.get("toMonth") ?? today;
  const fromMonth = params.get("fromMonth") ?? shiftMonth(toMonth, -5);
  const monthDistance = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
  if (!monthPattern.test(fromMonth) || !monthPattern.test(toMonth) || fromMonth > toMonth || monthDistance(toMonth) - monthDistance(fromMonth) > 23) {
    return jsonError(422, "RANGE_INVALID", "統計範圍不正確");
  }
  const previousMonth = shiftMonth(toMonth, -1);
  const queryFrom = previousMonth < fromMonth ? previousMonth : fromMonth;
  const range = monthRange(queryFrom);
  const endRange = monthRange(toMonth);
  if (!range || !endRange) return jsonError(422, "RANGE_INVALID", "統計範圍不正確");
  const [transactions, refunds] = await Promise.all([
    prisma.transaction.findMany({
      where: { ledgerId: context.ledger.id, transactionDate: { gte: range.start, lt: endRange.end }, kind: { in: ["income", "expense", "split_payment", "paid_by_other"] } },
      select: { kind: true, amount: true, transactionDate: true, categoryId: true, category: categorySelect, paymentSourceId: true, paymentSource: { select: { name: true } }, paymentMethod: true },
    }),
    prisma.refund.findMany({
      where: { ledgerId: context.ledger.id, refundDate: { gte: range.start, lt: endRange.end }, transaction: { kind: { in: ["expense", "split_payment"] } } },
      select: { selfAmount: true, refundDate: true, transaction: { select: { categoryId: true, category: categorySelect, paymentSourceId: true, paymentSource: { select: { name: true } }, paymentMethod: true } } },
    }),
  ]);

  const monthly = new Map<string, { month: string; grossExpense: number; refunds: number; expense: number; income: number; net: number; refundExceedsExpense: boolean; categoryMap: Map<string, CategoryBreakdown> }>();
  const monthEntry = (month: string) => {
    let entry = monthly.get(month);
    if (!entry) {
      entry = { month, grossExpense: 0, refunds: 0, expense: 0, income: 0, net: 0, refundExceedsExpense: false, categoryMap: new Map() };
      monthly.set(month, entry);
    }
    return entry;
  };
  const categoryMap = new Map<string, CategoryBreakdown>();
  const sourceMap = new Map<string, Breakdown>();
  const methodMap = new Map<string, Breakdown>();
  const expenseKinds = new Set(["expense", "split_payment", "paid_by_other"]);

  for (const transaction of transactions) {
    const month = transaction.transactionDate.toISOString().slice(0, 7);
    const bucket = monthEntry(month);
    if (transaction.kind === "income") { bucket.income += transaction.amount; continue; }
    if (!expenseKinds.has(transaction.kind)) continue;
    bucket.grossExpense += transaction.amount;
    for (const entry of categoryEntries(bucket.categoryMap, transaction.categoryId, transaction.category)) entry.grossExpense += transaction.amount;
    if (month >= fromMonth) {
      for (const entry of categoryEntries(categoryMap, transaction.categoryId, transaction.category)) entry.grossExpense += transaction.amount;
      item(sourceMap, transaction.paymentSourceId, transaction.paymentSource?.name ?? "未指定").grossExpense += transaction.amount;
      item(methodMap, transaction.paymentMethod, transaction.paymentMethod ?? "未指定").grossExpense += transaction.amount;
    }
  }
  for (const refund of refunds) {
    const month = refundMonth(refund.refundDate);
    const bucket = monthEntry(month);
    bucket.refunds += refund.selfAmount;
    for (const entry of categoryEntries(bucket.categoryMap, refund.transaction.categoryId, refund.transaction.category)) entry.refunds += refund.selfAmount;
    if (month >= fromMonth) {
      for (const entry of categoryEntries(categoryMap, refund.transaction.categoryId, refund.transaction.category)) entry.refunds += refund.selfAmount;
      item(sourceMap, refund.transaction.paymentSourceId, refund.transaction.paymentSource?.name ?? "未指定").refunds += refund.selfAmount;
      item(methodMap, refund.transaction.paymentMethod, refund.transaction.paymentMethod ?? "未指定").refunds += refund.selfAmount;
    }
  }
  for (const bucket of monthly.values()) {
    const totals = ledgerTotals(bucket);
    bucket.expense = totals.expense;
    bucket.net = totals.net;
    bucket.refundExceedsExpense = totals.refundExceedsExpense;
    for (const breakdown of bucket.categoryMap.values()) withExpense(breakdown);
  }
  for (const collection of [categoryMap, sourceMap, methodMap]) {
    for (const breakdown of collection.values()) withExpense(breakdown);
  }
  for (const breakdown of categoryMap.values()) breakdown.childMap?.forEach(withExpense);

  const requestedMonths: string[] = [];
  for (let month = fromMonth; month <= toMonth; month = shiftMonth(month, 1)) requestedMonths.push(month);
  const monthlyRows = requestedMonths.map((month) => {
    const value = monthEntry(month);
    const byCategory = [...value.categoryMap.values()].sort((a, b) => b.grossExpense - a.grossExpense || a.label.localeCompare(b.label)).map((entry) => ({ category: entry.label, amount: entry.grossExpense, refunds: entry.refunds, expense: entry.expense }));
    return { month, grossExpense: value.grossExpense, refunds: value.refunds, expense: value.expense, income: value.income, net: value.net, refundExceedsExpense: value.refundExceedsExpense, byCategory };
  });
  const totals = ledgerTotals(monthlyRows.reduce((sum, value) => ({
    grossExpense: sum.grossExpense + value.grossExpense,
    refunds: sum.refunds + value.refunds,
    income: sum.income + value.income,
  }), { grossExpense: 0, refunds: 0, income: 0 }));
  const current = monthEntry(toMonth).expense;
  const previous = monthEntry(previousMonth).expense;
  return Response.json({
    range: { fromMonth, toMonth, description: rangeDescription(fromMonth, toMonth) },
    monthly: monthlyRows,
    byCategory: [...categoryMap.values()].sort(byExpense).map(categoryOutput),
    byPaymentSource: [...sourceMap.values()].sort((a, b) => b.expense - a.expense || a.label.localeCompare(b.label)),
    byPaymentMethod: [...methodMap.values()].sort((a, b) => b.expense - a.expense || a.label.localeCompare(b.label)),
    comparison: { month: toMonth, previousMonth, expense: current, previousExpense: previous, changePercent: changePercent(current, previous) },
    totals,
    asOf,
  });
}, { viewable: true });
