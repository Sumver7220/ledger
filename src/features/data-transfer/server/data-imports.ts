import { prisma } from "@/shared/server/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/shared/domain/errors";
import { prototypeChoiceError, type PrototypeContent } from "./prototype-imports";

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

/** 識別格式不正確時當作找不到，不讓它進到資料庫查詢。 */
export function assertImportId(importId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) throw new DomainError("DATA_IMPORT_NOT_FOUND");
}

/** 鎖住還在預覽中的匯入作業；已完成或已取消就拒絕。 */
export async function lockPreviewingImport(tx: Prisma.TransactionClient, ledgerId: string, importId: string) {
  await tx.$queryRaw`SELECT import_id FROM data_imports WHERE import_id = ${importId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
  const dataImport = await tx.dataImport.findFirst({ where: { id: importId, ledgerId } });
  if (!dataImport) throw new DomainError("DATA_IMPORT_NOT_FOUND");
  if (dataImport.status !== "previewing") throw new DomainError("DATA_IMPORT_CLOSED");
  return dataImport;
}

export async function readDataImport(ledgerId: string, importId: string) {
  const dataImport = await prisma.dataImport.findFirst({ where: { id: importId, ledgerId } });
  if (!dataImport) throw new DomainError("DATA_IMPORT_NOT_FOUND");
  return dataImportResponse(dataImport);
}

export async function cancelDataImport(ledgerId: string, importId: string) {
  const cancelled = await prisma.$transaction(async (tx) => {
    const dataImport = await lockPreviewingImport(tx, ledgerId, importId);
    return tx.dataImport.update({
      where: { id: dataImport.id },
      // 取消就不該留著使用者的備份內容；作業本身保留，重複取消才能回報已結束。
      data: { status: "cancelled", originalContent: {}, version: { increment: 1 } },
    });
  });
  return dataImportResponse(cancelled);
}

/** 儲存原型匯入的選擇（預算月份、計畫進度）。 */
export async function saveImportChoices(ledgerId: string, importId: string, version: number, input: object) {
  const updated = await prisma.$transaction(async (tx) => {
    const dataImport = await lockPreviewingImport(tx, ledgerId, importId);
    if (dataImport.version !== version) throw new DomainError("VERSION_CONFLICT");
    if (dataImport.kind !== "prototype") throw new DomainError("CHOICES_UNSUPPORTED");
    const content = dataImport.originalContent as unknown as PrototypeContent;
    const choiceError = prototypeChoiceError(content, input);
    if (choiceError) {
      // 預覽時可以只選一部分，確認時才檢查必選的項目是否齊全。
      const choices = input as { budgetMonth?: unknown; plans?: unknown };
      const isPartial = !choices.budgetMonth || !Array.isArray(choices.plans) || choices.plans.length < (content.rec?.length ?? 0) + (content.inst?.length ?? 0);
      if (!isPartial) throw new DomainError("CHOICE_INVALID", undefined, choiceError);
    }
    return tx.dataImport.update({ where: { id: dataImport.id }, data: { choices: input as never, version: { increment: 1 } } });
  });
  return dataImportResponse(updated);
}
