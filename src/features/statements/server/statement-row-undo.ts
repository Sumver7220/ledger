import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { decideStatementRow, lockConfirmedStatementRow, statementCandidates } from "./statement-imports";
import { transactionDeleteBlockingReasons, transactionDeleteImpactInclude } from "@/features/transactions/server/transaction-delete-impact";
import { deleteRefund } from "@/features/transactions/server/refund-removal";

const UNDOABLE = ["linked", "backfilled", "ignored", "refund_resolved"];
// 資料庫要求已連結、已補記的列一定有交易，所以先連同狀態一起放掉，最後再決定狀態。
const RELEASED = { status: "pending", transactionId: null, isEffective: false, reason: null } as const;

// 把處理過的帳單列退回處理前的狀態：
// 連結 → 解除連結，交易保留；補記 → 刪除補記的支出；轉退款 → 刪除那筆退款；忽略 → 只改狀態。
export async function undoStatementRow(input: { ledgerId: string; batchId: string; rowId: string }) {
  return prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, input);
    if (!UNDOABLE.includes(row.status)) throw new DomainError("ROW_NOT_PROCESSED");
    const { ledgerId } = input;

    if (row.status === "backfilled" && row.transactionId) {
      await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${row.transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
      const transaction = await tx.transaction.findFirst({ where: { id: row.transactionId, ledgerId }, include: transactionDeleteImpactInclude });
      if (transaction) {
        const [blockingReason] = transactionDeleteBlockingReasons(transaction);
        if (blockingReason) throw new DomainError(blockingReason.code);
        await tx.statementImportRow.update({ where: { id: row.id }, data: RELEASED });
        await tx.planPeriod.updateMany({ where: { ledgerId, transactionId: transaction.id }, data: { status: "pending", transactionId: null, postingMethod: null } });
        await tx.transaction.delete({ where: { id: transaction.id } });
      }
    }

    if (row.status === "linked" && row.transactionId) {
      await tx.statementImportRow.update({ where: { id: row.id }, data: RELEASED });
      await tx.transaction.update({ where: { id: row.transactionId }, data: { version: { increment: 1 } } });
    }

    if (row.status === "refund_resolved" && row.refundId) {
      const refund = await tx.refund.findFirst({ where: { id: row.refundId, ledgerId }, select: { transactionId: true } });
      if (refund) {
        await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${refund.transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
        await deleteRefund(tx, { ledgerId, transactionId: refund.transactionId, refundId: row.refundId });
      }
    }

    // 解除連結或刪除之後再找候選，剛解除的那筆交易也會算進去。
    const hasCandidate = row.nature === "charge" && row.amount !== null
      && (await statementCandidates(ledgerId, row.paymentSourceId, row.amount, tx)).length > 0;
    const decision = decideStatementRow({ transactionDate: row.transactionDate, amount: row.amount, description: row.description, nature: row.nature, hasCandidate });
    await tx.statementImportRow.update({
      where: { id: row.id },
      data: { status: decision.status, reason: decision.reason, transactionId: null, refundId: null, isEffective: false },
    });
    return { rowId: row.id, status: decision.status };
  });
}
