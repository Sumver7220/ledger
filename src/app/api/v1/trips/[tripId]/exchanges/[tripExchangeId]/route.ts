import { parseExchange, preconditionRequired, readJson, readVersion, tripResponse, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { deleteExchange, editExchange } from "@/features/trips/server/service";

export const PUT = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = readVersion(request);
  if (version === null) return preconditionRequired();
  const input = parseExchange(await readJson(request));
  const { tripId, tripExchangeId = "" } = await params, viewer = viewerOf(context);
  await editExchange(viewer, tripId, tripExchangeId, version, input);
  return tripResponse(viewer, tripId);
});

export const DELETE = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = readVersion(request);
  if (version === null) return preconditionRequired();
  const { tripId, tripExchangeId = "" } = await params, viewer = viewerOf(context);
  await deleteExchange(viewer, tripId, tripExchangeId, version);
  return tripResponse(viewer, tripId);
});
