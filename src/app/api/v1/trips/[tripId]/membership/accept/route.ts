import { z } from "zod";
import { DomainError } from "@/shared/domain/errors";
import { counterpartySchema, mappingItemSchema, readJson, tripWrite, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { acceptInvitation } from "@/features/trips/server/service";

const schema = z.object({ counterparty: counterpartySchema, categoryMapping: z.array(mappingItemSchema).optional() });

export const POST = withTrip(async (request, context, { params }: TripRouteContext) => {
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) throw new DomainError("VALIDATION_FAILED");
  const { tripId } = await params, viewer = viewerOf(context);
  return tripWrite(request, viewer, `POST /trips/${tripId}/membership/accept`, parsed.data, (tx) => acceptInvitation(tx, viewer, tripId, parsed.data), tripId, 200);
});
