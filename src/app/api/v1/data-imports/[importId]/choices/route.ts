import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { dataImportResponse } from "@/features/data-transfer/server/data-imports";
import { PrototypeContent, prototypeChoiceError } from "@/features/data-transfer/server/prototype-imports";

export const PUT = withLedger(async (request, ledgerContext, context: RouteContext<"/api/v1/data-imports/[importId]/choices">) => {
  const { importId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)) return jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在");
  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== "object" || Array.isArray(input)) return jsonError(422, "VALIDATION_FAILED", "匯入選擇格式不正確");
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT import_id FROM data_imports WHERE import_id = ${importId}::uuid AND ledger_id = ${ledgerContext.ledger.id}::uuid FOR UPDATE`;
    const dataImport = await tx.dataImport.findFirst({ where: { id: importId, ledgerId: ledgerContext.ledger.id } });
    if (!dataImport) return { error: jsonError(404, "DATA_IMPORT_NOT_FOUND", "匯入作業不存在") };
    if (dataImport.status !== "previewing") return { error: jsonError(409, "DATA_IMPORT_CLOSED", "匯入作業已結束") };
    if (dataImport.version !== version) return { error: jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新") };
    if (dataImport.kind !== "prototype") return { error: jsonError(422, "CHOICES_UNSUPPORTED", "此匯入作業不接受選擇") };
    const content = dataImport.originalContent as unknown as PrototypeContent;
    const choiceError = prototypeChoiceError(content, input);
    if (choiceError) {
      // Partial choices are valid during preview; required choices are checked atomically at confirmation.
      const choices = input as { budgetMonth?: unknown; plans?: unknown };
      const isPartial = !choices.budgetMonth || !Array.isArray(choices.plans) || choices.plans.length < (content.rec?.length ?? 0) + (content.inst?.length ?? 0);
      if (!isPartial) return { error: jsonError(422, "CHOICE_INVALID", choiceError) };
    }
    const updated = await tx.dataImport.update({ where: { id: dataImport.id }, data: { choices: input as never, version: { increment: 1 } } });
    return { dataImport: updated };
  });
  if (result.error) return result.error;
  return Response.json(await dataImportResponse(result.dataImport));
});
