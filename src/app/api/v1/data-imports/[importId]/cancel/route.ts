import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { dataImportResponse } from "@/features/data-transfer/server/data-imports";

export const POST = withLedger(async (request, ledgerContext, context: RouteContext<"/api/v1/data-imports/[importId]/cancel">) => {
  const { importId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) {
    return jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在");
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT import_id FROM data_imports WHERE import_id = ${importId}::uuid AND ledger_id = ${ledgerContext.ledger.id}::uuid FOR UPDATE`;
    const dataImport = await tx.dataImport.findFirst({ where: { id: importId, ledgerId: ledgerContext.ledger.id } });
    if (!dataImport) return { error: jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在") };
    if (dataImport.status !== "previewing") return { error: jsonError(409, "DATA_IMPORT_CLOSED", "匯入作業已結束") };
    const cancelled = await tx.dataImport.update({
      where: { id: dataImport.id },
      // 取消就不該留著使用者的備份內容；作業本身保留，重複取消才能回報已結束。
      data: { status: "cancelled", originalContent: {}, version: { increment: 1 } },
    });
    return { dataImport: cancelled };
  });
  if (result.error) return result.error;
  return Response.json(await dataImportResponse(result.dataImport));
});
