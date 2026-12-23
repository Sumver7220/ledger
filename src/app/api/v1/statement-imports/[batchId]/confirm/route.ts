import { withLedger } from "@/shared/server/access/with-ledger";
import { decideStatementRow, readStatementImport, statementCandidates } from "@/features/statements/server/statement-imports";
import { idempotentResponse, writeOnce } from "@/shared/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ batchId: string }> };
export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId } = await params;
  const eventKey = request.headers.get("idempotency-key") ?? undefined;
  return idempotentResponse(await writeOnce(context.ledger.id, eventKey, "POST /statement-imports/confirm", { batchId }, async (tx) => {
    await tx.$queryRaw`SELECT batch_id FROM statement_imports WHERE batch_id = ${batchId}::uuid AND ledger_id = ${context.ledger.id}::uuid FOR UPDATE`;
    const batch = await tx.statementImport.findFirst({ where: { id: batchId, ledgerId: context.ledger.id }, include: { rows: { orderBy: { rowNumber: "asc" } } } });
    if (!batch) throw new DomainError("IMPORT_BATCH_NOT_FOUND");
    if (batch.status === "confirmed") throw new DomainError("BATCH_ALREADY_CONFIRMED");
    await tx.statementImport.update({ where: { id: batchId }, data: { status: "confirmed", confirmedAt: new Date(), version: { increment: 1 } } });
    // 上傳時另一份預覽可能還沒確認，所以確認當下要再比對一次，同一筆才不會被處理兩次。
    const prior = await tx.statementImportRow.findMany({
      where: { ledgerId: context.ledger.id, paymentSourceId: batch.paymentSourceId, rowKey: { in: batch.rows.map((row) => row.rowKey) }, batchId: { not: batchId }, batch: { status: "confirmed" }, status: { not: "duplicate" } },
      select: { id: true, rowKey: true },
    });
    const priorByKey = new Map(prior.map((row) => [row.rowKey, row.id]));
    for (const row of batch.rows) {
      if (row.status === "duplicate") continue;
      const duplicateOfRowId = priorByKey.get(row.rowKey);
      if (duplicateOfRowId) {
        await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "duplicate", reason: "已處理過", duplicateOfRowId } });
        continue;
      }
      const hasCandidate = Boolean(row.transactionDate && row.amount !== null && row.description && row.nature === "charge"
        && (await statementCandidates(context.ledger.id, batch.paymentSourceId, row.amount, tx)).length > 0);
      const decision = decideStatementRow({ ...row, hasCandidate });
      if (decision.status !== "pending") await tx.statementImportRow.update({ where: { id: row.id }, data: decision });
    }
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    const result = await readStatementImport(context.ledger.id, batchId, tx);
    return { body: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue, targetType: "statement_import", targetId: batchId };
  }, 200));
}, { errors: { BATCH_ALREADY_CONFIRMED: { message: "批次已確認" } } });
