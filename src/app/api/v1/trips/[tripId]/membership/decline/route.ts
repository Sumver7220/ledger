import { viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { declineInvitation } from "@/features/trips/server/members";

export const POST = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params;
  await declineInvitation(viewerOf(context), tripId);
  return new Response(null, { status: 204 });
});
