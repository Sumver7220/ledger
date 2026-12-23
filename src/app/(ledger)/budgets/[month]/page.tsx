import { BudgetWorkspace } from "@/features/budgets/ui/budget-workspace";

// Resolve the dynamic route segment at request time; the ledger layout already
// requires request-time rendering for authentication.
export const instant = false;

export default async function Page({ params }: PageProps<"/budgets/[month]">) {
  const { month } = await params;
  return <BudgetWorkspace initialMonth={month} />;
}
