import type { Prisma } from "@/generated/prisma/client";
import { DomainError } from "@/shared/domain/errors";

// 修改或刪除退款前，先拿掉它分配出去的部分與產生的退款應退還往來；應退還已有結清時不能動。
export async function removeAllocationDebts(tx: Prisma.TransactionClient, refundId: string) {
  const payableDebts = await tx.debt.findMany({ where: { sourceRefundId: refundId }, include: { settlements: true } });
  if (payableDebts.some((debt) => debt.settlements.length > 0)) throw new DomainError("RELATED_DEBT_HAS_SETTLEMENTS");
  await tx.refundAllocation.deleteMany({ where: { refundId } });
  if (payableDebts.length) await tx.debt.deleteMany({ where: { id: { in: payableDebts.map((debt) => debt.id) } } });
}

// 刪除一筆退款。由帳單退款列轉來的退款，那一列回到退款待處理；原交易版本加一。
// 呼叫端要先鎖住原交易。
export async function deleteRefund(tx: Prisma.TransactionClient, input: { ledgerId: string; transactionId: string; refundId: string }) {
  await removeAllocationDebts(tx, input.refundId);
  await tx.statementImportRow.updateMany({
    where: { ledgerId: input.ledgerId, refundId: input.refundId },
    data: { status: "refund_pending", refundId: null, reason: null },
  });
  await tx.refund.delete({ where: { id: input.refundId } });
  await tx.transaction.update({ where: { id: input.transactionId }, data: { version: { increment: 1 } } });
}
