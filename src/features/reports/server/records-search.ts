import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { debtBalance } from "@/features/debts/domain/debt-balance";
import { monthRange } from "@/shared/server/access/ledger-context";
import { currentTaipeiDate } from "@/shared/server/clock";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { ledgerSameNameIndexes } from "@/features/debts/server/same-name-indexes";
import { z } from "zod";
import { ledgerTotals } from "@/features/reports/domain/ledger-totals";
import { dailyTotals } from "@/features/reports/domain/daily-totals";
import { searchAmount } from "@/features/reports/domain/search-amount";
import { compareRecordBoundaries, encodeRecordCursor, readRecordsPagination, type RecordBoundary } from "./records-pagination";
import { recordPageKeys } from "./records-page-keys";
import { hasExactFilters, hasNameFilters, matchingTransactionIds, parseExactFilters } from "./spending-filters";

const dateSchema = z.iso.date();
const channels = ["web", "line", "csv", "fixed_plan", "installment_plan", "data_import", "shortcut"] as const;
const recordTypes = ["income", "expense", "debt"] as const;
// 計入收支的交易種類：收入，以及個人金額計入支出的一般支出、代墊付款、他人代付。
const PERSONAL_KINDS: string[] = ["income", "expense", "split_payment", "paid_by_other"];
const toDateText = (value: Date) => value.toISOString().slice(0, 10);

function resolveFilterDateRange(params: URLSearchParams) {
  const month = params.get("month");
  const from = params.get("from");
  const to = params.get("to");
  if (month && !monthRange(month)) return { error: true as const };
  if ((from && !dateSchema.safeParse(from).success) || (to && !dateSchema.safeParse(to).success)) return { error: true as const };
  if (from && to && from > to) return { error: true as const };

  const monthDates = month ? monthRange(month)! : null;
  let start = monthDates?.start;
  let end = monthDates?.end;
  if (from) {
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    start = start && start > fromDate ? start : fromDate;
  }
  if (to) {
    const toDate = new Date(`${to}T00:00:00.000Z`);
    toDate.setUTCDate(toDate.getUTCDate() + 1);
    end = end && end < toDate ? end : toDate;
  }
  return { range: start || end ? { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } : undefined };
}

/** excludeDebts：查看對方帳本時不列往來款（借出、借入等往來列）。 */
export async function searchRecords(ledgerId: string, params: URLSearchParams, { excludeDebts = false }: { excludeDebts?: boolean } = {}) {
  const dateResult = resolveFilterDateRange(params);
  if ("error" in dateResult) return { error: "FILTER_INVALID" as const };

  const recordType = params.get("recordType");
  const categoryId = params.get("categoryId");
  const paymentSourceId = params.get("paymentSourceId");
  const q = params.get("q")?.trim();
  const qAmount = q ? searchAmount(q) : null;
  const channel = params.get("channel") ?? params.get("source");
  const reconciliationStatus = params.get("reconciliationStatus");
  if (recordType && !recordTypes.includes(recordType as (typeof recordTypes)[number])) return { error: "FILTER_INVALID" as const };
  if (categoryId && !z.string().uuid().safeParse(categoryId).success) return { error: "FILTER_INVALID" as const };
  if (paymentSourceId && !z.string().uuid().safeParse(paymentSourceId).success) return { error: "FILTER_INVALID" as const };
  if (channel && !channels.includes(channel as (typeof channels)[number])) return { error: "FILTER_INVALID" as const };
  if (reconciliationStatus && !["reconciled", "unreconciled"].includes(reconciliationStatus)) return { error: "FILTER_INVALID" as const };
  const exact = parseExactFilters(params);
  if (!exact) return { error: "FILTER_INVALID" as const };

  // 日期以外的條件：收支直接套用；退款套用在原消費上（002 FR-017）。
  // matchedIds：N01 名稱條件在交易快照內預查出的交易識別（undefined 表示沒有名稱條件）。
  const buildFilters = (matchedIds: string[] | undefined) => {
    const transactionFilter: Prisma.TransactionWhereInput = {
      ledgerId,
      ...(matchedIds ? { id: { in: matchedIds } } : {}),
      ...(recordType === "income" ? { kind: "income" } : recordType === "expense" ? { kind: { in: ["expense", "split_payment", "paid_by_other"] } } : {}),
      // 篩選大類時一併列出它底下子類別的紀錄；categoryScope=direct 只含直接記在該分類上的。
      ...(categoryId && exact.categoryScope === "direct" ? { categoryId } : categoryId ? { AND: [{ OR: [{ categoryId }, { category: { parentId: categoryId } }] }] } : {}),
      ...(paymentSourceId ? { paymentSourceId } : {}),
      ...(channel ? { createdVia: channel as (typeof channels)[number] } : {}),
      ...(reconciliationStatus ? { statementRows: reconciliationStatus === "reconciled" ? { some: {} } : { none: {} } } : {}),
      // 搜尋也找商家、備註與付款來源名稱；輸入整數金額（可含逗號或 NT$）時比對金額或付款合計（R06）。
      ...(q ? { OR: [
        { title: { contains: q, mode: "insensitive" } },
        { merchant: { contains: q, mode: "insensitive" } },
        { category: { name: { contains: q, mode: "insensitive" } } },
        { note: { contains: q, mode: "insensitive" } },
        { paymentSource: { name: { contains: q, mode: "insensitive" } } },
        ...(qAmount !== null ? [{ amount: qAmount }, { paymentTotal: qAmount }] : []),
      ] } : {}),
    };
    const transactionWhere: Prisma.TransactionWhereInput = {
      ...transactionFilter,
      ...(dateResult.range ? { transactionDate: dateResult.range } : {}),
    };
    // 退款依退款日期落在範圍內計入（001 FR-037、FR-073，與總覽同口徑），只計原消費為一般支出或代墊付款者。
    const refundWhere: Prisma.RefundWhereInput = {
      ledgerId,
      ...(dateResult.range ? { refundDate: dateResult.range } : {}),
      transaction: { AND: [transactionFilter, { kind: { in: ["expense", "split_payment"] } }] },
    };
    return { transactionWhere, refundWhere };
  };
  const refundIsExcluded = recordType === "income" || recordType === "debt";

  const debtWhere: Prisma.DebtWhereInput = {
    ledgerId,
    ...(dateResult.range ? { occurredOn: dateResult.range } : {}),
    ...(channel ? { createdVia: channel as (typeof channels)[number] } : {}),
    ...(q ? { OR: [
      { description: { contains: q, mode: "insensitive" } },
      { counterparty: { name: { contains: q, mode: "insensitive" } } },
      ...(qAmount !== null ? [{ originalAmount: qAmount }] : []),
    ] } : {}),
  };
  // 往來不受分類／商家／項目條件影響，有這些條件時直接排除（與既有 categoryId 一致）。
  const debtIsExcluded = excludeDebts || recordType === "income" || recordType === "expense" || Boolean(categoryId || paymentSourceId || reconciliationStatus) || hasExactFilters(exact);

  const pagination = readRecordsPagination(ledgerId, params);
  if (!pagination) return { error: "FILTER_INVALID" as const };
  const { limit, cursor, scope } = pagination;
  const includeTransactions = recordType !== "debt";
  const includeRefunds = !refundIsExcluded;
  const includeDebts = !debtIsExcluded;
  const withDays = Boolean(params.get("month") && !params.get("from") && !params.get("to"));

  return prisma.$transaction(async (client) => {
    // ID 預查與排序鍵、合計、明細、每日資料共用同一個 RepeatableRead 快照與 client。
    const matchedIds = hasNameFilters(exact) ? await matchingTransactionIds(client, ledgerId, exact) : undefined;
    const { transactionWhere, refundWhere } = buildFilters(matchedIds);
    // 先查最多每來源 limit+1 個輕量排序鍵，合併後只載入本頁的詳細關聯。
    const [transactionKeys, refundKeys, debtKeys, groups, refundAggregate, debtCount] = await Promise.all([
      includeTransactions ? recordPageKeys(client, ledgerId, params, dateResult.range, "transaction", cursor, limit + 1, exact) : [],
      includeRefunds ? recordPageKeys(client, ledgerId, params, dateResult.range, "refund", cursor, limit + 1, exact) : [],
      includeDebts ? recordPageKeys(client, ledgerId, params, dateResult.range, "debt", cursor, limit + 1, exact) : [],
      includeTransactions ? client.transaction.groupBy({ by: ["kind"], where: transactionWhere, _sum: { amount: true }, _count: { _all: true } }) : [],
      includeRefunds ? client.refund.aggregate({ where: refundWhere, _sum: { selfAmount: true }, _count: { _all: true } }) : null,
      includeDebts ? client.debt.count({ where: debtWhere }) : 0,
    ]);
    const candidates = [...transactionKeys, ...refundKeys, ...debtKeys].sort(compareRecordBoundaries);
    const page = candidates.slice(0, limit);
    const ids = (kind: RecordBoundary["kind"]) => page.filter((row) => row.kind === kind).map((row) => row.id);
    const [transactions, refunds, debts] = await Promise.all([
      ids("transaction").length ? client.transaction.findMany({ where: { ledgerId, id: { in: ids("transaction") } }, ...transactionView }) : [],
      ids("refund").length ? client.refund.findMany({ where: { ledgerId, id: { in: ids("refund") } }, include: { transaction: { select: { id: true, title: true } } } }) : [],
      ids("debt").length ? client.debt.findMany({ where: { ledgerId, id: { in: ids("debt") } }, include: { counterparty: true, settlements: true, allocations: true } }) : [],
    ]);
    const indexes = debts.length || transactions.some((row) => row.sourcedDebts.length) ? await ledgerSameNameIndexes(ledgerId, client) : new Map<string, number>();
    const transactionById = new Map(transactions.map((row) => [row.id, row]));
    const refundById = new Map(refunds.map((row) => [row.id, row]));
    const debtById = new Map(debts.map((row) => [row.id, row]));
    const today = currentTaipeiDate();
    const items = page.map((row) => {
      if (row.kind === "transaction") {
        const transaction = transactionById.get(row.id)!;
        return { recordType: transaction.kind === "income" ? "income" as const : "expense" as const, transaction: toTransactionSummary(transaction, indexes) };
      }
      if (row.kind === "refund") {
        const refund = refundById.get(row.id)!;
        return { recordType: "refund" as const, refund: { refundId: refund.id, refundDate: toDateText(refund.refundDate), amount: refund.amount, selfAmount: refund.selfAmount, transactionId: refund.transaction.id, transactionTitle: refund.transaction.title } };
      }
      const debt = debtById.get(row.id)!;
      const { settledAmount, refundOffsetAmount } = debtBalance(debt.originalAmount, debt.settlements, debt.allocations);
      const remainingAmount = Math.max(0, debt.originalAmount - settledAmount - refundOffsetAmount);
      const dueOn = debt.dueOn ? toDateText(debt.dueOn) : null;
      const overdue = Boolean(dueOn && remainingAmount > 0 && dueOn < today);
      return { recordType: "debt" as const, debt: { debtId: debt.id, direction: debt.direction, counterparty: { counterpartyId: debt.counterparty.id, name: debt.counterparty.name, sameNameIndex: indexes.get(debt.counterparty.id) ?? 1 }, originalAmount: debt.originalAmount, occurredOn: toDateText(debt.occurredOn), dueOn, remainingAmount, status: remainingAmount === 0 ? "settled" as const : overdue ? "overdue" as const : "open" as const, overdue } };
    });
    const amount = (income: boolean) => groups.filter((group) => income ? group.kind === "income" : PERSONAL_KINDS.includes(group.kind) && group.kind !== "income").reduce((sum, group) => sum + (group._sum.amount ?? 0), 0);
    const totals = ledgerTotals({ income: amount(true), grossExpense: amount(false), refunds: refundAggregate?._sum.selfAmount ?? 0 });
    let days = null;
    if (withDays) {
      // 每月最多 31 日 × 4 種交易；只回傳分組合計，不為月曆載入全部交易關聯。
      const [dailyTransactions, dailyRefunds] = await Promise.all([
        includeTransactions ? client.transaction.groupBy({ by: ["transactionDate", "kind"], where: transactionWhere, _sum: { amount: true } }) : [],
        includeRefunds ? client.refund.groupBy({ by: ["refundDate"], where: refundWhere, _sum: { selfAmount: true } }) : [],
      ]);
      days = dailyTotals(dailyTransactions.map((row) => ({ date: toDateText(row.transactionDate), kind: row.kind === "income" ? "income" : "expense", amount: row._sum.amount ?? 0 })), dailyRefunds.map((row) => ({ date: toDateText(row.refundDate), selfAmount: row._sum.selfAmount ?? 0 })));
    }
    const tally = (income: boolean) => groups.filter((group) => (group.kind === "income") === income).reduce((sum, group) => sum + group._count._all, 0);
    const counts = { expense: tally(false), income: tally(true), refund: refundAggregate?._count._all ?? 0, debt: debtCount };
    return { items, count: counts.expense + counts.income + counts.refund + counts.debt, counts, totals: { income: totals.income, expense: totals.expense, refunds: totals.refunds, net: totals.net }, days, today, nextCursor: candidates.length > limit ? encodeRecordCursor(page.at(-1)!, scope) : null };
  }, { isolationLevel: "RepeatableRead" });
}

