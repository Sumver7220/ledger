import type { Ledger } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { refundableTotal, remainingRefundable } from "@/features/transactions/domain/refund-balance";
import { toTransactionSummary, transactionView } from "@/features/transactions/server/transaction-view";
import { lockConfirmedStatementRow } from "./statement-imports";

// 對帳單的每一列只能處理一次：補記、連結、轉成退款或忽略。復原在 statement-row-undo.ts。

export type StatementRowRef = { ledgerId: string; batchId: string; rowId: string };

/** 補記：帳上沒有這筆，依帳單建立支出。 */
export async function backfillStatementRow(ledger: Pick<Ledger, "id" | "defaultPaymentMethod">, ref: Omit<StatementRowRef, "ledgerId">, input: { categoryId: string; title?: string }) {
  const ledgerId = ledger.id;
  const transaction = await prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, { ledgerId, ...ref });
    if (!["pending", "suspected_match"].includes(row.status)) throw new DomainError("ROW_ALREADY_PROCESSED");
    if (!row.transactionDate || row.amount === null || row.nature !== "charge") throw new DomainError("ROW_UNPROCESSABLE");
    // 從信用卡帳單補記的支出，付款方式就是信用卡，不是帳本預設值。
    const source = await tx.paymentSource.findFirst({ where: { id: row.paymentSourceId, ledgerId }, select: { sourceType: true } });
    const created = await tx.transaction.create({ data: {
      ledgerId, kind: "expense", transactionDate: row.transactionDate,
      title: input.title ?? row.description, categoryId: input.categoryId,
      paymentMethod: source?.sourceType === "credit_card" ? "credit_card" : ledger.defaultPaymentMethod ?? "cash", paymentSourceId: row.paymentSourceId,
      amount: row.amount, createdVia: "csv",
    } });
    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "backfilled", isEffective: true, transactionId: created.id } });
    return tx.transaction.findFirstOrThrow({ where: { id: created.id, ledgerId }, ...transactionView });
  });
  return { row: { rowId: ref.rowId, status: "backfilled", transactionId: transaction.id }, transaction: toTransactionSummary(transaction) };
}

/** 連結：帳上已經記過，標成已對帳。 */
export async function linkStatementRow(ref: StatementRowRef, transactionId: string) {
  const { ledgerId } = ref;
  return prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, ref);
    if (!["pending", "suspected_match"].includes(row.status)) throw new DomainError("ROW_ALREADY_PROCESSED");
    if (row.nature !== "charge") throw new DomainError("ROW_NOT_CHARGE");

    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId } });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    if (transaction.paymentSourceId !== row.paymentSourceId) throw new DomainError("PAYMENT_SOURCE_MISMATCH");
    const matchesAmount = transaction.kind === "expense"
      ? transaction.amount === row.amount
      : transaction.kind === "split_payment" && transaction.paymentTotal === row.amount;
    if (!matchesAmount) throw new DomainError("AMOUNT_MISMATCH");
    if (await tx.statementImportRow.findFirst({ where: { transactionId: transaction.id, ledgerId } })) {
      throw new DomainError("TRANSACTION_ALREADY_RECONCILED");
    }

    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "linked", isEffective: true, transactionId: transaction.id } });
    const updated = await tx.transaction.update({ where: { id: transaction.id }, data: { version: { increment: 1 } } });
    return {
      row: { rowId: row.id, status: "linked", transactionId: transaction.id },
      transaction: { transactionId: transaction.id, reconciliationStatus: "reconciled", version: updated.version },
    };
  });
}

/** 轉成退款：帳單上的退款列，記到原本那筆消費底下。 */
export async function refundStatementRow(ref: StatementRowRef, transactionId: string) {
  const { ledgerId } = ref;
  return prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, ref);
    if (row.status !== "refund_pending" || row.nature !== "refund" || !row.transactionDate) throw new DomainError("ROW_NOT_REFUND_PENDING");

    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId }, ...transactionView });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    if (transaction.kind !== "expense") throw new DomainError("REFUND_TARGET_UNSUPPORTED");
    const refundable = remainingRefundable(refundableTotal(transaction.kind, transaction.amount, transaction.paymentTotal), transaction.refunds);
    if (row.amount === null || row.amount > refundable) throw new DomainError("EXCEEDS_REFUNDABLE");

    const refund = await tx.refund.create({ data: {
      ledgerId, transactionId: transaction.id,
      refundDate: row.transactionDate, amount: row.amount, selfAmount: row.amount, createdVia: "csv",
    } });
    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "refund_resolved", refundId: refund.id } });
    await tx.transaction.update({ where: { id: transaction.id }, data: { version: { increment: 1 } } });
    const updated = await tx.transaction.findFirstOrThrow({ where: { id: transaction.id, ledgerId }, ...transactionView });
    return {
      row: { rowId: ref.rowId, status: "refund_resolved", refundId: refund.id },
      refund: { refundId: refund.id, refundDate: refund.refundDate.toISOString().slice(0, 10), amount: refund.amount },
      transaction: toTransactionSummary(updated),
    };
  });
}

export async function ignoreStatementRow(ref: StatementRowRef) {
  await prisma.$transaction(async (tx) => {
    const row = await lockConfirmedStatementRow(tx, ref);
    // 找不到原消費的退款列也可以忽略。
    if (!["pending", "suspected_match", "refund_pending"].includes(row.status)) throw new DomainError("ROW_ALREADY_PROCESSED");
    await tx.statementImportRow.update({ where: { id: row.id }, data: { status: "ignored", reason: null } });
  });
  return { row: { rowId: ref.rowId, status: "ignored" }, transaction: null };
}
