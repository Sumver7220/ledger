import { jsonError } from "@/server/ledger-context";
import { withLedger } from "@/server/http/with-ledger";
import { prisma } from "@/server/db/prisma";
import { dataImportResponse } from "@/server/data-imports";

export const GET = withLedger(async (request, ledgerContext, context: RouteContext<"/api/v1/data-imports/[importId]">) => {
  const { importId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) {
    return jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在");
  }

  const dataImport = await prisma.dataImport.findFirst({ where: { id: importId, ledgerId: ledgerContext.ledger.id } });
  if (!dataImport) return jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在");

  return Response.json(await dataImportResponse(dataImport));
});
