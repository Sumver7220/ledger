import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { readStatementImport } from "@/features/statements/server/statement-imports";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ batchId: string }> };
export const GET = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  const batch = await readStatementImport(context.ledger.id, batchId);
  if (!batch) return jsonError(404, "IMPORT_BATCH_NOT_FOUND", "批次不存在");
  return Response.json(batch);
});

// 取消預覽時連同上傳的帳單內容一起刪除。已確認的帳單是對帳紀錄，不能刪。
export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT batch_id FROM statement_imports WHERE batch_id = ${batchId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const batch = await tx.statementImport.findFirst({ where: { id: batchId, ledgerId: context.ledger.id } });
    if (!batch) throw new DomainError("IMPORT_BATCH_NOT_FOUND");
    if (batch.status === "confirmed") throw new DomainError("BATCH_ALREADY_CONFIRMED");
    await tx.statementImportRow.deleteMany({ where: { ledgerId: context.ledger.id, batchId } });
    await tx.statementImport.delete({ where: { id: batchId } });
  });
  return new Response(null, { status: 204 });
}, { errors: { BATCH_ALREADY_CONFIRMED: { message: "批次已確認" } } });
