import { parseExchange, readJson, tripResponse, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { deleteExchange, editExchange } from "@/features/trips/server/exchanges";
import { requireVersion } from "@/shared/server/http/version";

export const PUT = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = requireVersion(request);
  const input = parseExchange(await readJson(request));
  const { tripId, tripExchangeId = "" } = await params, viewer = viewerOf(context);
  await editExchange(viewer, tripId, tripExchangeId, version, input);
  return tripResponse(viewer, tripId);
});

export const DELETE = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = requireVersion(request);
  const { tripId, tripExchangeId = "" } = await params, viewer = viewerOf(context);
  await deleteExchange(viewer, tripId, tripExchangeId, version);
  return tripResponse(viewer, tripId);
});
