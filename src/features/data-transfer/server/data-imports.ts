import { prisma } from "@/shared/server/db/prisma";
import type { Prisma } from "@/generated/prisma/client";

type DataImportRow = NonNullable<Awaited<ReturnType<typeof prisma.dataImport.findFirst>>>;

export async function dataImportResponse(dataImport: DataImportRow, client: Prisma.TransactionClient = prisma) {
  const alreadyImported = dataImport.kind === "prototype" && !!(await client.dataImport.findFirst({
    where: {
      ledgerId: dataImport.ledgerId,
      kind: "prototype",
      sourceFingerprint: dataImport.sourceFingerprint,
      status: "completed",
      id: { not: dataImport.id },
    },
    select: { id: true },
  }));
  const preview = dataImport.preview as unknown as { pendingChoices?: string[] };
  return {
    importId: dataImport.id,
    kind: dataImport.kind,
    status: dataImport.status,
    fileName: dataImport.fileName,
    alreadyImported,
    preview: dataImport.preview,
    pendingChoices: preview.pendingChoices ?? [],
    choices: dataImport.choices,
    diffReport: dataImport.diffReport,
    version: dataImport.version,
    createdAt: dataImport.createdAt.toISOString(),
    completedAt: dataImport.completedAt?.toISOString() ?? null,
  };
}
