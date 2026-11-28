import { viewerOf, type TripRouteContext, withTrip } from "@/server/trips/http";
import { leaveTrip } from "@/server/trips/service";

export const POST = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params;
  await leaveTrip(viewerOf(context), tripId);
  return new Response(null, { status: 204 });
});
