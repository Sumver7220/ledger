import { parseExchange, readJson, tripWrite, viewerOf, type TripRouteContext, withTrip } from "@/server/trips/http";
import { recordExchange } from "@/server/trips/service";

export const POST = withTrip(async (request, context, { params }: TripRouteContext) => {
  const input = parseExchange(await readJson(request));
  const { tripId } = await params, viewer = viewerOf(context);
  return tripWrite(request, viewer, `POST /trips/${tripId}/exchanges`, input, (tx) => recordExchange(tx, viewer, tripId, input), tripId);
});
