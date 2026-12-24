import { DataImportWorkspace } from "@/features/data-transfer/ui/data-import-workspace";

export const instant = false;

export default async function Page({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind } = await searchParams;
  return <DataImportWorkspace initialKind={kind === "prototype" ? "prototype" : "full_backup"} />;
}
