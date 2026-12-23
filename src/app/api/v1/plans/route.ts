import { jsonError, monthRange } from "@/server/ledger-context";
import { withLedger } from "@/server/http/with-ledger";
import { currentTaipeiMonth } from "@/server/clock";
import { addMonths, materializeFixedPeriods, monthDate, periodSummary, planInclude, planSummary } from "@/server/fixed-plans";
import { prisma } from "@/server/db/prisma";
import { getCommitmentWithForecast } from "@/server/monthly-commitment";

export const GET = withLedger(async (request, context) => {
  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? currentTaipeiMonth();
  const range = monthRange(month);
  if (!range) return jsonError(422, "MONTH_INVALID", "月份不正確");
  const upcomingMonth = addMonths(month, 3);
  const plans = await prisma.plan.findMany({ where: { ledgerId: context.ledger.id }, include: planInclude, orderBy: [{ status: "asc" }, { kind: "asc" }, { name: "asc" }] });
  await materializeFixedPeriods(prisma, plans.filter((item) => item.kind === "fixed"), upcomingMonth);
  const [periods, { commitment, forecast }] = await Promise.all([
    prisma.planPeriod.findMany({
      where: { ledgerId: context.ledger.id, periodMonth: { lte: monthDate(upcomingMonth) }, plan: { status: "active" } },
      include: { plan: { select: { id: true, name: true, kind: true } }, transaction: { select: { amount: true } } },
      orderBy: [{ dueDate: "asc" }, { plan: { kind: "asc" } }, { plan: { name: "asc" } }],
    }),
    getCommitmentWithForecast(context.ledger.id, month),
  ]);
  const items = periods.map((period) => periodSummary(period, period.plan));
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
