import { prisma } from "@/shared/server/db/prisma";
import type { PaymentMethodValue } from "@/shared/domain/display-order";
import { toTransactionSummary, transactionView } from "./transaction-view";
import type { PaymentMethod } from "@/generated/prisma/enums";
import { idempotentWrite, writeOnce } from "@/shared/server/idempotent-write";
import { transactionDeleteBlockingReasons, transactionDeleteImpactInclude } from "./transaction-delete-impact";
import { DomainError } from "@/shared/domain/errors";
import { ledgerSameNameIndexes } from "@/features/debts/server/same-name-indexes";

export type UpdateTransactionInput = {
  kind?: "income" | "expense";
  amount?: number;
  title?: string;
  transactionDate?: string;
  categoryId?: string | null;
  paymentMethod?: PaymentMethod | null;
  paymentSourceId?: string | null;
  merchant?: string | null;
  note?: string | null;
};

export async function updateTransaction(
  ledgerId: string,
  transactionId: string,
  version: number,
  input: UpdateTransactionInput,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
    const existing = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId }, ...transactionView });
    if (!existing) throw new DomainError("RECORD_NOT_FOUND");
    if (existing.version !== version) throw new DomainError("VERSION_CONFLICT");
    // 代墊付款的金額要整組修改（PUT /split-payments）；其他欄位可以在這裡改。
    if (existing.kind === "split_payment" && (input.amount !== undefined || input.kind !== undefined)) throw new DomainError("SPLIT_PAYMENT_REQUIRES_GROUP_EDIT");
    if (existing.kind === "paid_by_other" && input.kind !== undefined) throw new DomainError("KIND_CHANGE_BLOCKED");
    if (existing.kind !== "income" && existing.kind !== "expense" && existing.kind !== "paid_by_other" && existing.kind !== "split_payment") throw new DomainError("KIND_CHANGE_BLOCKED");
    const kind = input.kind ?? existing.kind;
    if (kind !== existing.kind && existing.refunds.length) throw new DomainError("KIND_CHANGE_BLOCKED");
    if (input.amount !== undefined && existing.kind === "expense" && input.amount < existing.refunds.reduce((sum, refund) => sum + refund.amount, 0)) {
      throw new DomainError("AMOUNT_BELOW_REFUNDED");
    }
    if (input.amount !== undefined && existing.kind === "paid_by_other") {
      const debt = existing.sourcedDebts.find((item) => item.direction === "paid_by_other");
      const repaid = debt?.settlements.reduce((sum, settlement) => sum + settlement.amount, 0) ?? 0;
      if (input.amount < repaid) throw new DomainError("AMOUNT_BELOW_REPAID");
    }
    const categoryId = input.categoryId === undefined ? existing.categoryId : input.categoryId;
    if (kind === "expense" && !categoryId) throw new DomainError("REQUIRED_FIELD_MISSING");
    if (categoryId && (kind === "income" || kind === "expense" || input.categoryId !== undefined)) {
      const category = await tx.category.findFirst({ where: { id: categoryId, ledgerId, kind: kind === "income" ? "income" : "expense", archivedAt: null } });
      if (!category) throw new DomainError("CATEGORY_UNAVAILABLE");
    }
    const updated = await tx.transaction.update({ where: { id: existing.id }, data: {
      ...input,
      transactionDate: input.transactionDate ? new Date(`${input.transactionDate}T00:00:00.000Z`) : undefined,
      categoryId,
      paymentMethod: kind === "expense" ? input.paymentMethod ?? existing.paymentMethod ?? "cash" : kind === "income" ? null : input.paymentMethod ?? existing.paymentMethod,
      paymentSourceId: kind === "expense" ? input.paymentSourceId ?? existing.paymentSourceId : kind === "income" ? null : input.paymentSourceId ?? existing.paymentSourceId,
      version: { increment: 1 },
    }, ...transactionView });
    if (existing.kind === "paid_by_other" && input.amount !== undefined) {
      const debts = existing.sourcedDebts.filter((item) => item.direction === "paid_by_other");
      if (!debts.length) throw new DomainError("KIND_CHANGE_BLOCKED");
      for (const debt of debts) {
        await tx.debt.update({ where: { id: debt.id }, data: { originalAmount: input.amount, version: { increment: 1 } } });
      }
    }
    return toTransactionSummary(updated);
  });
}

export async function deleteTransaction(ledgerId: string, transactionId: string, version: number) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
    const existing = await tx.transaction.findFirst({
      where: { id: transactionId, ledgerId },
      include: transactionDeleteImpactInclude,
    });
    if (!existing) throw new DomainError("RECORD_NOT_FOUND");
    if (existing.version !== version) throw new DomainError("VERSION_CONFLICT");
    const [blockingReason] = transactionDeleteBlockingReasons(existing);
    if (blockingReason) throw new DomainError(blockingReason.code);

    await tx.planPeriod.updateMany({
      where: { ledgerId, transactionId: existing.id },
      data: { status: "pending", transactionId: null, postingMethod: null },
    });
    await tx.statementImportRow.updateMany({
      where: { ledgerId, transactionId: existing.id },
      data: { status: "pending", transactionId: null, isEffective: false, reason: null },
    });
    if (existing.sourcedDebts.length) {
      await tx.debt.deleteMany({ where: { id: { in: existing.sourcedDebts.map((debt) => debt.id) }, ledgerId } });
    }
    await tx.transaction.delete({ where: { id: existing.id } });
  });
}

export type RecordTransactionInput = {
  kind: "income" | "expense";
  amount: number;
  title: string;
  transactionDate: string;
  categoryId?: string;
  paymentMethod?: PaymentMethodValue;
  paymentSourceId?: string;
  merchant?: string;
  note?: string;
};

type RecordTransactionResult =
  | { error: { code: string; message: string; status?: number; retryable?: true } }
  | { transaction: ReturnType<typeof toTransactionSummary> }
  | { replay: { status: number; body: unknown } };

export async function recordTransaction(
  ledger: { id: string; defaultCategoryId: string | null; defaultPaymentMethod: PaymentMethod | null; defaultPaymentSourceId: string | null },
  input: RecordTransactionInput,
  eventKey?: string,
): Promise<RecordTransactionResult> {
  const categoryId = input.categoryId ?? (input.kind === "expense" ? ledger.defaultCategoryId : null);
  if (input.kind === "expense" && !categoryId) {
    return { error: { code: "REQUIRED_FIELD_MISSING", message: "請選擇分類" } };
  }
  const paymentSourceId = input.paymentSourceId ?? (input.kind === "expense" ? ledger.defaultPaymentSourceId : null);
  const [category, source] = await Promise.all([
    categoryId ? prisma.category.findFirst({ where: { id: categoryId, ledgerId: ledger.id, kind: input.kind, archivedAt: null } }) : null,
    paymentSourceId ? prisma.paymentSource.findFirst({ where: { id: paymentSourceId, ledgerId: ledger.id, archivedAt: null } }) : null,
  ]);
  if (categoryId && !category) return { error: { code: "CATEGORY_UNAVAILABLE", message: "分類不可用" } };
  if (paymentSourceId && !source) return { error: { code: "PAYMENT_SOURCE_UNAVAILABLE", message: "付款來源不可用" } };

  const data = {
      ledgerId: ledger.id,
      kind: input.kind,
      amount: input.amount,
      title: input.title,
      transactionDate: new Date(`${input.transactionDate}T00:00:00.000Z`),
      categoryId,
      paymentMethod: input.kind === "expense" ? input.paymentMethod ?? ledger.defaultPaymentMethod ?? "cash" : null,
      paymentSourceId: input.kind === "expense" ? paymentSourceId : null,
      merchant: input.merchant ?? null,
      note: input.note,
      createdVia: "web",
  } as const;

  if (eventKey) {
    const result = await idempotentWrite(ledger.id, eventKey, "POST /transactions", input, async (tx) => {
      const created = await tx.transaction.create({ data, ...transactionView });
      return { body: toTransactionSummary(created), targetType: "transaction", targetId: created.id };
    });
    if ("error" in result && result.error) return { error: result.error };
    if ("replay" in result && result.replay) return { replay: result.replay };
    return { transaction: result.success.body as ReturnType<typeof toTransactionSummary> };
  }

  const transaction = await prisma.transaction.create({ data, ...transactionView });
  return { transaction: toTransactionSummary(transaction) };
}

export type RecordPaidByOtherInput = {
  payer: { counterpartyId: string } | { newName: string };
  amount: number;
  title: string;
  transactionDate: string;
  categoryId?: string;
  merchant?: string;
  note?: string;
};

export async function recordPaidByOther(
  ledger: { id: string; defaultCategoryId: string | null },
  input: RecordPaidByOtherInput,
  eventKey?: string,
) {
  const categoryId = input.categoryId ?? ledger.defaultCategoryId;
  if (!categoryId) return { error: { code: "REQUIRED_FIELD_MISSING", message: "請選擇支出分類" } } as const;
  const category = await prisma.category.findFirst({ where: { id: categoryId, ledgerId: ledger.id, kind: "expense", archivedAt: null } });
  if (!category) return { error: { code: "CATEGORY_UNAVAILABLE", message: "分類不可用" } } as const;

  if ("counterpartyId" in input.payer) {
    const counterparty = await prisma.counterparty.findFirst({ where: { id: input.payer.counterpartyId, ledgerId: ledger.id } });
    if (!counterparty) return { error: { code: "COUNTERPARTY_NOT_FOUND", message: "找不到代付對象" } } as const;
  }

  return writeOnce(ledger.id, eventKey, "POST /paid-by-other", input, async (tx) => {
    const person = "counterpartyId" in input.payer
      ? await tx.counterparty.findFirstOrThrow({ where: { id: input.payer.counterpartyId, ledgerId: ledger.id } })
      : await tx.counterparty.create({ data: { ledgerId: ledger.id, name: input.payer.newName } });
    const created = await tx.transaction.create({
      data: {
        ledgerId: ledger.id,
        kind: "paid_by_other",
        amount: input.amount,
        paymentTotal: null,
        title: input.title,
        transactionDate: new Date(`${input.transactionDate}T00:00:00.000Z`),
        categoryId,
        note: input.note,
        merchant: input.merchant?.trim() || null,
        createdVia: "web",
      },
    });
    await tx.debt.create({
      data: {
        ledgerId: ledger.id,
        counterpartyId: person.id,
        direction: "paid_by_other",
        originalAmount: input.amount,
        occurredOn: created.transactionDate,
        description: created.title,
        sourceTransactionId: created.id,
        createdVia: "web",
      },
    });
    const complete = await tx.transaction.findFirstOrThrow({ where: { id: created.id, ledgerId: ledger.id }, ...transactionView });
    // 新名稱可能建立第二位同名對象，序號要在同一交易內取得。
    return {
      body: toTransactionSummary(complete, await ledgerSameNameIndexes(ledger.id, tx)),
      targetType: "transaction",
      targetId: created.id,
    };
  });
}
