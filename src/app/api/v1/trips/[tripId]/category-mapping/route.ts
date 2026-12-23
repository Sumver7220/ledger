import { z } from "zod";
import { DomainError } from "@/shared/domain/errors";
import { mappingItemSchema, readJson, tripResponse, viewerOf, type TripRouteContext, withTrip } from "@/features/trips/server/http";
import { setCategoryMapping } from "@/features/trips/server/category-mapping";

const schema = z.object({ items: z.array(mappingItemSchema).min(1) });

export const PUT = withTrip(async (request, context, { params }: TripRouteContext) => {
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) throw new DomainError("VALIDATION_FAILED");
  const { tripId } = await params, viewer = viewerOf(context);
  await setCategoryMapping(viewer, tripId, parsed.data.items);
  return tripResponse(viewer, tripId);
});
