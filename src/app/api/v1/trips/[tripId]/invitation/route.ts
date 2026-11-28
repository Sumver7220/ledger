import { tripResponse, viewerOf, type TripRouteContext, withTrip } from "@/server/trips/http";
import { cancelInvitation, inviteCompanion } from "@/server/trips/service";

export const POST = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params, viewer = viewerOf(context);
  await inviteCompanion(viewer, tripId);
  return tripResponse(viewer, tripId);
});

export const DELETE = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params, viewer = viewerOf(context);
  await cancelInvitation(viewer, tripId);
  return tripResponse(viewer, tripId);
});
