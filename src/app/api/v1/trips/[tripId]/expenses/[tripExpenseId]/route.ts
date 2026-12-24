import { parseExpense, readJson, tripResponse, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { deleteExpense, editExpense } from "@/features/trips/server/expenses";
import { requireVersion } from "@/shared/server/http/version";

export const PUT = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = requireVersion(request);
  const input = parseExpense(await readJson(request));
  const { tripId, tripExpenseId = "" } = await params, viewer = viewerOf(context);
  await editExpense(viewer, tripId, tripExpenseId, version, input);
  return tripResponse(viewer, tripId);
});

export const DELETE = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = requireVersion(request);
  const { tripId, tripExpenseId = "" } = await params, viewer = viewerOf(context);
  await deleteExpense(viewer, tripId, tripExpenseId, version);
  return tripResponse(viewer, tripId);
});
