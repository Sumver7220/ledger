import { parseExchange, readJson, tripWrite, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { recordExchange } from "@/features/trips/server/exchanges";

export const POST = withTrip(async (request, context, { params }: TripRouteContext) => {
  const input = parseExchange(await readJson(request));
  const { tripId } = await params, viewer = viewerOf(context);
  return tripWrite(request, viewer, `POST /trips/${tripId}/exchanges`, input, (tx) => recordExchange(tx, viewer, tripId, input), tripId);
});
