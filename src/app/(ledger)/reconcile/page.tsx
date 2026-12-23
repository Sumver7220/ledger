import { StatementReconciliationWorkspace } from "@/features/statements/ui/statement-reconciliation-workspace";

export const instant = false;

export default async function Page({ searchParams }: PageProps<"/reconcile">) {
  const { batch } = await searchParams;
  const batchId = typeof batch === "string" ? batch : undefined;
  // 換帳單時重新掛載，舊帳單的狀態不會留到下一份。
  return <StatementReconciliationWorkspace key={batchId ?? "home"} batchId={batchId} />;
}
