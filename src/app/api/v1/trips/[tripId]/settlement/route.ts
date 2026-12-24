import { z } from "zod";
import { DomainError } from "@/shared/domain/errors";
import { readJson, tripResponse, tripWrite, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { settleTrip, unsettleTrip } from "@/features/trips/server/settlement";

const schema = z.object({ settledOn: z.iso.date() });

export const POST = withTrip(async (request, context, { params }: TripRouteContext) => {
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) throw new DomainError("REQUIRED_FIELD_MISSING");
  const { tripId } = await params, viewer = viewerOf(context);
  return tripWrite(request, viewer, `POST /trips/${tripId}/settlement`, parsed.data, (tx) => settleTrip(tx, viewer, tripId, parsed.data.settledOn), tripId, 200);
});

export const DELETE = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params, viewer = viewerOf(context);
  await unsettleTrip(viewer, tripId);
  return tripResponse(viewer, tripId);
});
