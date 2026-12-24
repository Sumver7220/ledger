import { Prisma } from "@/generated/prisma/client";
import type { RecordBoundary } from "./records-pagination";
import { searchAmount } from "@/features/reports/domain/search-amount";
import { nameFilterPredicates, type ExactFilters } from "./spending-filters";

// 排序鍵保留 PostgreSQL 的微秒；JS Date／Prisma 日期參數會截為毫秒，不能拿來續頁。
export async function recordPageKeys(client: Prisma.TransactionClient, ledgerId: string, params: URLSearchParams, range: { gte?: Date; lt?: Date } | undefined, kind: RecordBoundary["kind"], cursor: RecordBoundary | null, take: number, exact: ExactFilters) {
  const q = params.get("q")?.trim();
  const channel = params.get("channel") ?? params.get("source");
  const type = params.get("recordType");
  const transaction = [Prisma.sql`t.ledger_id = ${ledgerId}::uuid`];
  if (type === "income") transaction.push(Prisma.sql`t.kind = 'income'`);
  if (type === "expense") transaction.push(Prisma.sql`t.kind IN ('expense', 'split_payment', 'paid_by_other')`);
  // 與 records-search.ts 一致：篩選大類時也包含子類別；categoryScope=direct 時只含直接記在該分類上的。
  if (params.get("categoryId") && exact.categoryScope === "direct") transaction.push(Prisma.sql`t.category_id = ${params.get("categoryId")}::uuid`);
  else if (params.get("categoryId")) transaction.push(Prisma.sql`(t.category_id = ${params.get("categoryId")}::uuid OR EXISTS (SELECT 1 FROM categories c WHERE c.ledger_id = t.ledger_id AND c.category_id = t.category_id AND c.parent_category_id = ${params.get("categoryId")}::uuid))`);
  if (params.get("paymentSourceId")) transaction.push(Prisma.sql`t.payment_source_id = ${params.get("paymentSourceId")}::uuid`);
  if (channel) transaction.push(Prisma.sql`t.created_via::text = ${channel}`);
  // N01 商家／項目／未填商家：與 ID 預查相同的 SQL 正規化（退款以 JOIN 的原交易 t 套用）。
  transaction.push(...nameFilterPredicates(exact));
  // 與 records-search.ts 的 Prisma 條件一致：名稱、分類、備註、付款來源，整數金額另比對金額與付款合計（R06）。
  const qAmount = q ? searchAmount(q) : null;
  const amountMatch = qAmount !== null ? Prisma.sql` OR t.amount = ${qAmount} OR t.payment_total = ${qAmount}` : Prisma.empty;
  if (q) transaction.push(Prisma.sql`(t.title ILIKE ${`%${q}%`} OR t.merchant ILIKE ${`%${q}%`} OR t.note ILIKE ${`%${q}%`} OR EXISTS (SELECT 1 FROM categories c WHERE c.ledger_id = t.ledger_id AND c.category_id = t.category_id AND c.name ILIKE ${`%${q}%`}) OR EXISTS (SELECT 1 FROM payment_sources p WHERE p.ledger_id = t.ledger_id AND p.payment_source_id = t.payment_source_id AND p.name ILIKE ${`%${q}%`})${amountMatch})`);
  const reconciled = Prisma.sql`EXISTS (SELECT 1 FROM statement_import_rows s WHERE s.ledger_id = t.ledger_id AND s.transaction_id = t.transaction_id)`;
  if (params.get("reconciliationStatus")) transaction.push(params.get("reconciliationStatus") === "reconciled" ? reconciled : Prisma.sql`NOT ${reconciled}`);

  const source = kind === "transaction" ? Prisma.sql`transactions t` : kind === "refund" ? Prisma.sql`refunds r JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id` : Prisma.sql`debts d`;
  const alias = kind === "transaction" ? "t" : kind === "refund" ? "r" : "d";
  const date = Prisma.raw(`${alias}.${kind === "transaction" ? "transaction_date" : kind === "refund" ? "refund_date" : "occurred_on"}`);
  const id = Prisma.raw(`${alias}.${kind === "transaction" ? "transaction_id" : kind === "refund" ? "refund_id" : "debt_id"}`);
  const createdAt = Prisma.raw(`${alias}.created_at`);
  const predicates = kind === "debt" ? [Prisma.sql`d.ledger_id = ${ledgerId}::uuid`] : transaction;
  if (kind === "refund") predicates.push(Prisma.sql`r.ledger_id = ${ledgerId}::uuid AND t.kind IN ('expense', 'split_payment')`);
  if (kind === "debt") {
    if (channel) predicates.push(Prisma.sql`d.created_via::text = ${channel}`);
    const debtAmountMatch = qAmount !== null ? Prisma.sql` OR d.original_amount = ${qAmount}` : Prisma.empty;
    if (q) predicates.push(Prisma.sql`(d.description ILIKE ${`%${q}%`} OR EXISTS (SELECT 1 FROM counterparties c WHERE c.ledger_id = d.ledger_id AND c.counterparty_id = d.counterparty_id AND c.name ILIKE ${`%${q}%`})${debtAmountMatch})`);
  }
  if (range?.gte) predicates.push(Prisma.sql`${date} >= ${range.gte.toISOString().slice(0, 10)}::date`);
  if (range?.lt) predicates.push(Prisma.sql`${date} < ${range.lt.toISOString().slice(0, 10)}::date`);
  if (cursor) predicates.push(Prisma.sql`(${date}, ${createdAt}, ${id}, ${kind}::text) < (${cursor.date}::date, ${cursor.createdAt}::timestamptz, ${cursor.id}::uuid, ${cursor.kind}::text)`);
  return client.$queryRaw<RecordBoundary[]>(Prisma.sql`SELECT ${id} AS id, to_char(${date}, 'YYYY-MM-DD') AS date, to_char(${createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt", ${kind}::text AS kind FROM ${source} WHERE ${Prisma.join(predicates, " AND ")} ORDER BY ${date} DESC, ${createdAt} DESC, ${id} DESC LIMIT ${take}`);
}
