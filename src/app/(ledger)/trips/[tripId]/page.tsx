import { TripWorkspace } from "@/features/trips/ui/trip-workspace";

export const instant = false;

export default async function Page({ params, searchParams }: PageProps<"/trips/[tripId]">) {
  const [{ tripId }, { edit }] = await Promise.all([params, searchParams]);
  return <TripWorkspace key={tripId} tripId={tripId} editExpenseId={typeof edit === "string" ? edit : undefined} />;
}
