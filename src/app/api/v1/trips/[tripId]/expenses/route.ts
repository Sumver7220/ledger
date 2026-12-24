import { parseExpense, readJson, tripWrite, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { recordExpense } from "@/features/trips/server/expenses";

export const POST = withTrip(async (request, context, { params }: TripRouteContext) => {
  const input = parseExpense(await readJson(request));
  const { tripId } = await params, viewer = viewerOf(context);
  return tripWrite(request, viewer, `POST /trips/${tripId}/expenses`, input, (tx) => recordExpense(tx, viewer, tripId, input), tripId);
});
