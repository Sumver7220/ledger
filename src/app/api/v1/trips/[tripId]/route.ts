import { z } from "zod";
import { DomainError } from "@/shared/domain/errors";
import { preconditionRequired, readJson, readVersion, tripResponse, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { deleteTrip, editTrip } from "@/features/trips/server/service";

const schema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  cashPaymentSourceId: z.string().uuid().optional(),
}).strict();

export const GET = withTrip(async (_request, context, { params }: TripRouteContext) => {
  const { tripId } = await params;
  return tripResponse(viewerOf(context), tripId);
});

export const PATCH = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = readVersion(request);
  if (version === null) return preconditionRequired();
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) throw new DomainError("VALIDATION_FAILED");
  const { tripId } = await params, viewer = viewerOf(context);
  await editTrip(viewer, tripId, version, parsed.data);
  return tripResponse(viewer, tripId);
});

export const DELETE = withTrip(async (request, context, { params }: TripRouteContext) => {
  const version = readVersion(request);
  if (version === null) return preconditionRequired();
  const { tripId } = await params;
  await deleteTrip(viewerOf(context), tripId, version);
  return new Response(null, { status: 204 });
});
