import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { getBudgetStatus } from "@/features/budgets/server/budget-status";
import { copyPreviousBudget } from "@/features/budgets/server/budgets";

type RouteContext = { params: Promise<{ month: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { month } = await params;
  const result = await copyPreviousBudget(context.ledger.id, month);
  if (result.error) return jsonError(result.error.status, result.error.code, result.error.message);
  const status = await getBudgetStatus(context.ledger.id, month);
  if (!status) return jsonError(422, "MONTH_INVALID", "月份不正確");
  return Response.json(status, { status: 201 });
});
