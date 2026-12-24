import { auth } from "@/shared/server/access/auth";
import { prisma } from "@/shared/server/db/prisma";
import { testOnly } from "@/shared/server/test-support";

// 操作前快照涵蓋的帳務表（後端與前端 dsl.md 共通約定）。
const SNAPSHOT_TABLES = [
  "transactions",
  "refunds",
  "refund_allocations",
  "debts",
  "settlements",
  "counterparties",
  "categories",
  "payment_sources",
  "monthly_budgets",
  "category_budgets",
  "plans",
  "plan_status_changes",
  "plan_periods",
  "statement_imports",
  "statement_import_rows",
  "data_imports",
  "data_import_mappings",
  "ledgers",
] as const;

// 以登入者的帳本為準；測試 helper 也可直接帶 ?ledgerId=。
export const GET = testOnly(async (request) => {
  const url = new URL(request.url);
  let ledgerId = url.searchParams.get("ledgerId");
  if (!ledgerId) {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return new Response(null, { status: 401 });
    const ledger = await prisma.ledger.findUnique({ where: { ownerUserId: session.user.id } });
    if (!ledger) return Response.json({ ledgerId: null, tables: {} });
    ledgerId = ledger.id;
  }
  const tables: Record<string, unknown[]> = {};
  for (const table of SNAPSHOT_TABLES) {
    tables[table] = await prisma.$queryRawUnsafe(
      `SELECT * FROM "${table}" WHERE ledger_id = $1::uuid ORDER BY 1`,
      ledgerId,
    );
  }
  return Response.json({ ledgerId, tables });
});
