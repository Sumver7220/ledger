import { DebtWorkspace } from "@/components/debt-workspace";

export const instant = false;

export default async function Page({ searchParams }: PageProps<"/balances">) {
  const { side } = await searchParams;
  return <DebtWorkspace initialSide={side === "payable" || side === "receivable" ? side : undefined} />;
}
