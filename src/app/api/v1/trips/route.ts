import { z } from "zod";
import { DomainError } from "@/shared/domain/errors";
import { counterpartySchema, readJson, tripWrite, viewerOf, withTrip } from "@/features/trips/server/http";
import { createTrip } from "@/features/trips/server/trips";
import { listTrips } from "@/features/trips/server/trip-view";

const schema = z.object({
  name: z.string().trim().min(1).max(60),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  companion: counterpartySchema,
  cashPaymentSourceId: z.string().uuid().optional(),
});

export const GET = withTrip(async (_request, context) => Response.json(await listTrips(viewerOf(context))));

export const POST = withTrip(async (request, context) => {
  const body = await readJson(request);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const missing = parsed.error.issues.some((issue) => issue.code === "invalid_type" && (issue.input === undefined || issue.input === null));
    throw new DomainError(missing ? "REQUIRED_FIELD_MISSING" : "VALIDATION_FAILED");
  }
  const viewer = viewerOf(context);
  return tripWrite(request, viewer, "POST /trips", parsed.data, (tx) => createTrip(tx, viewer, parsed.data), (tripId) => tripId);
});
