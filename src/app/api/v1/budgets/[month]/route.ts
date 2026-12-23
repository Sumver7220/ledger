import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { monthRange } from "@/shared/domain/month";
import { readVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountOrZeroSchema } from "@/shared/server/http/schemas";
import { getBudgetStatus } from "@/features/budgets/server/budget-status";
import { saveMonthlyBudget } from "@/features/budgets/server/budgets";

type RouteContext = { params: Promise<{ month: string }> };
const requestSchema = z.object({
  totalBudget: amountOrZeroSchema.nullable(),
  categoryBudgets: z.array(z.object({ categoryId: z.string().uuid(), amount: amountOrZeroSchema })).max(100),
  expectedIncome: amountOrZeroSchema.nullable(),
});

export const GET = withLedger(async (request, context, { params }: RouteContext) => {
  const { month } = await params;
  const status = await getBudgetStatus(context.ledger.id, month);
  if (!status) return jsonError(422, "MONTH_INVALID", "月份不正確");
  return Response.json(status);
}, { viewable: true });

export const PUT = withLedger(async (request, context, { params }: RouteContext) => {
  const { month } = await params;
  const range = monthRange(month);
  if (!range) return jsonError(422, "MONTH_INVALID", "月份不正確");
  const version = readVersion(request);
  if (version === null || version < 0) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "BUDGET_AMOUNT_INVALID", "金額不正確");
  const { totalBudget, categoryBudgets, expectedIncome } = parsed.data;
  if (new Set(categoryBudgets.map((item) => item.categoryId)).size !== categoryBudgets.length) {
    return jsonError(422, "BUDGET_AMOUNT_INVALID", "金額不正確");
  }
  const saved = await saveMonthlyBudget(context.ledger.id, range.start, version, { totalBudget, categoryBudgets, expectedIncome });
  if (saved.error) return jsonError(saved.error.status, saved.error.code, saved.error.message);
  const status = await getBudgetStatus(context.ledger.id, month);
  if (!status) return jsonError(422, "MONTH_INVALID", "月份不正確");
  return Response.json(status);
});
