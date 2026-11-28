import { viewerOf, type TripRouteContext, withTrip } from "@/server/trips/http";
import { declineInvitation } from "@/server/trips/service";

export const POST = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params;
  await declineInvitation(viewerOf(context), tripId);
  return new Response(null, { status: 204 });
});
