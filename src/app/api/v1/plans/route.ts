import { jsonError, monthRange } from "@/server/ledger-context";
import { withLedger } from "@/server/http/with-ledger";
import { addMonths, currentTaipeiMonth, materializeFixedPeriods, monthDate, periodSummary, planInclude, planSummary } from "@/server/fixed-plans";
import { prisma } from "@/server/db/prisma";
import { getCommitmentWithForecast } from "@/server/monthly-commitment";

export const GET = withLedger(async (request, context) => {
  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? currentTaipeiMonth();
  const range = monthRange(month);
  if (!range) return jsonError(422, "MONTH_INVALID", "月份不正確");
  const upcomingMonth = addMonths(month, 3);
  const plans = await prisma.plan.findMany({ where: { ledgerId: context.ledger.id }, include: planInclude, orderBy: [{ status: "asc" }, { kind: "asc" }, { name: "asc" }] });
  await prisma.$transaction(async (tx) => {
    for (const plan of plans.filter((item) => item.kind === "fixed")) await materializeFixedPeriods(tx, plan, upcomingMonth);
  });
  const periods = await prisma.planPeriod.findMany({
    where: { ledgerId: context.ledger.id, periodMonth: { lte: monthDate(upcomingMonth) }, plan: { status: "active" } },
    include: { plan: { select: { id: true, name: true, kind: true } }, transaction: { select: { amount: true } } },
    orderBy: [{ dueDate: "asc" }, { plan: { kind: "asc" } }, { plan: { name: "asc" } }],
  });
  const items = periods.map((period) => periodSummary(period, period.plan));
  const { commitment, forecast } = await getCommitmentWithForecast(context.ledger.id, month);
  return Response.json({
    month,
    pendingThisMonth: items.filter((item) => item.periodMonth <= month && item.status === "pending"),
    handledThisMonth: items.filter((item) => item.periodMonth === month && item.status !== "pending"),
    upcoming: items.filter((item) => item.periodMonth > month && item.status === "pending"),
    plans: plans.map(planSummary),
    commitment,
    forecast,
  });
}, { viewable: true });
