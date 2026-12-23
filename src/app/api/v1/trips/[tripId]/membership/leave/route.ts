import { viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { leaveTrip } from "@/features/trips/server/service";

export const POST = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params;
  await leaveTrip(viewerOf(context), tripId);
  return new Response(null, { status: 204 });
});
