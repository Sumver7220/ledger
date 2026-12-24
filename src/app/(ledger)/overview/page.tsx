import OverviewClient from "@/features/reports/ui/overview-client";

// The ledger layout is request-time rendered for authentication, so resolving
// the overview query at the page boundary is intentionally blocking as well.
export const instant = false;

export default async function Page({ searchParams }: PageProps<"/overview">) {
  const { month } = await searchParams;
  const initialMonth = typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : undefined;
  return <OverviewClient initialMonth={initialMonth} />;
}
