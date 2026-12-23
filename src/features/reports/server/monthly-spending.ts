import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { normalizedColumn, trimmedColumn } from "./spending-filters";
import { spendingQueryPeriods, type SpendingPeriods } from "@/features/reports/domain/spending-periods";
import { monthlySpending, type SpendingEvent, type SpendingMode } from "@/features/reports/domain/monthly-spending";

// N01 GET /analysis/month 的資料來源（技術計畫 2.3、14.4）。
// 以單一 SQL 陳述式（同一快照）讀出整月與上期比較期間的消費、退款事件；商家／項目在 SQL 以
// spending-filters 的同一組建構器正規化，與紀錄精確篩選一致。不經 records 的 ID 預查。

type EventRow = {
  type: "expense" | "refund";
  date: string;
  amount: number;
  category_id: string;
  category_name: string;
  parent_id: string | null;
  parent_name: string | null;
  merchant_canonical: string | null;
  merchant_label: string | null;
  title_canonical: string;
  title_label: string;
  source_date: string;
  source_created_at: string;
  source_id: string;
};

function dateIn(column: Prisma.Sql, periods: SpendingPeriods) {
  const ranges = spendingQueryPeriods(periods).map((period) => Prisma.sql`${column} BETWEEN ${period.from}::date AND ${period.to}::date`);
  return Prisma.sql`(${Prisma.join(ranges, " OR ")})`;
}

// 兩種事件共用的原消費欄位（交易別名 t、分類 c、大類 p）。
const sourceColumns = Prisma.sql`
  t.category_id::text AS category_id, c.name AS category_name, c.parent_category_id::text AS parent_id, p.name AS parent_name,
  ${normalizedColumn("merchant")} AS merchant_canonical, ${trimmedColumn("merchant")} AS merchant_label,
  ${normalizedColumn("title")} AS title_canonical, ${trimmedColumn("title")} AS title_label,
  to_char(t.transaction_date, 'YYYY-MM-DD') AS source_date,
  to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS source_created_at,
  t.transaction_id::text AS source_id`;
const categoryJoin = Prisma.sql`
  JOIN categories c ON c.category_id = t.category_id
  LEFT JOIN categories p ON p.category_id = c.parent_category_id`;

async function spendingEvents(ledgerId: string, periods: SpendingPeriods): Promise<SpendingEvent[]> {
  const rows = await prisma.$queryRaw<EventRow[]>(Prisma.sql`
    SELECT 'expense' AS type, to_char(t.transaction_date, 'YYYY-MM-DD') AS date, t.amount AS amount, ${sourceColumns}
      FROM transactions t ${categoryJoin}
     WHERE t.ledger_id = ${ledgerId}::uuid
       AND t.kind IN ('expense', 'split_payment', 'paid_by_other')
       AND ${dateIn(Prisma.sql`t.transaction_date`, periods)}
    UNION ALL
    SELECT 'refund' AS type, to_char(r.refund_date, 'YYYY-MM-DD') AS date, r.self_amount AS amount, ${sourceColumns}
      FROM refunds r
      JOIN transactions t ON t.ledger_id = r.ledger_id AND t.transaction_id = r.transaction_id
      ${categoryJoin}
     WHERE r.ledger_id = ${ledgerId}::uuid
       AND t.kind IN ('expense', 'split_payment')
       AND ${dateIn(Prisma.sql`r.refund_date`, periods)}`);
  return rows.map((row) => ({
    type: row.type,
    date: row.date,
    amount: row.amount,
    category: { id: row.category_id, name: row.category_name, parentId: row.parent_id, parentName: row.parent_name },
    merchant: { canonical: row.merchant_canonical, label: row.merchant_label },
    title: { canonical: row.title_canonical, label: row.title_label },
    source: { date: row.source_date, createdAt: row.source_created_at, id: row.source_id },
  }));
}

export async function getMonthlySpending(ledgerId: string, periods: SpendingPeriods, modes: readonly SpendingMode[]) {
  return monthlySpending(periods, await spendingEvents(ledgerId, periods), modes);
}
