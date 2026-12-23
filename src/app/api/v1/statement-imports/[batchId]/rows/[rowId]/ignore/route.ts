import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { lockConfirmedStatementRow } from "@/features/statements/server/statement-imports";
import { DomainError } from "@/shared/domain/errors";

type RouteContext = { params: Promise<{ batchId: string; rowId: string }> };

export const POST = withLedger(async (request, context, { params }: RouteContext) => {
  const { batchId, rowId } = await params;

  await prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, { ledgerId: context.ledger.id, batchId, rowId });
    // 找不到原消費的退款列也可以忽略。
    if (!["pending", "suspected_match", "refund_pending"].includes(row.status)) throw new DomainError("ROW_ALREADY_PROCESSED");
    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "ignored", reason: null } });
  });

  return Response.json({ row: { rowId, status: "ignored" }, transaction: null });
});
