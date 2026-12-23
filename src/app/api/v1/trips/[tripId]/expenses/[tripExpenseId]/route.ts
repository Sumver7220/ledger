import { parseExpense, preconditionRequired, readJson, readVersion, tripResponse, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { deleteExpense, editExpense } from "@/features/trips/server/service";

export const PUT = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = readVersion(request);
  if (version === null) return preconditionRequired();
  const input = parseExpense(await readJson(request));
  const { tripId, tripExpenseId = "" } = await params, viewer = viewerOf(context);
  await editExpense(viewer, tripId, tripExpenseId, version, input);
  return tripResponse(viewer, tripId);
});

export const DELETE = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = readVersion(request);
  if (version === null) return preconditionRequired();
  const { tripId, tripExpenseId = "" } = await params, viewer = viewerOf(context);
  await deleteExpense(viewer, tripId, tripExpenseId, version);
  return tripResponse(viewer, tripId);
});
