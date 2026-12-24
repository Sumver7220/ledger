import type { Ledger } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import type { PaymentMethodValue } from "@/shared/domain/display-order";
import { takeWriteFault } from "@/shared/server/fault-injection";
import { writeOnce } from "@/shared/server/idempotent-write";
import { transactionView } from "./transaction-view";
import { DomainError } from "@/shared/domain/errors";

type CounterpartyRef = { counterpartyId: string } | { newName: string };

type CreateSplitPaymentInput = {
  paymentTotal: number;
  selfShare: number;
  shares: Array<{ counterparty: CounterpartyRef; amount: number }>;
  title: string;
  transactionDate: string;
  categoryId: string;
  categoryName: string;
  paymentMethod: PaymentMethodValue | null;
  paymentSourceId: string;
  paymentSourceName: string;
  merchant?: string;
  note?: string;
};

/** 分攤依建立時間列出；同一次寫入的往來常落在同一毫秒，所以依填寫順序逐筆加 1 毫秒。
 * 也要晚於代墊付款本身，兩者在所有紀錄裡的先後才固定。 */
const shareCreatedAt = (first: number, index: number) => new Date(first + index);

type SplitPaymentRequest = Omit<CreateSplitPaymentInput, "categoryId" | "categoryName" | "paymentMethod" | "paymentSourceId" | "paymentSourceName"> & {
  categoryId?: string;
  paymentMethod?: PaymentMethodValue;
  paymentSourceId?: string;
};

/** 記一筆代墊付款；沒選的分類、付款方式與付款來源用記帳預設值。 */
export async function recordSplitPayment(ledger: Pick<Ledger, "id" | "defaultCategoryId" | "defaultPaymentMethod" | "defaultPaymentSourceId">, input: SplitPaymentRequest, eventKey?: string) {
  const ledgerId = ledger.id;
  const categoryId = input.categoryId ?? ledger.defaultCategoryId;
  if (!categoryId) throw new DomainError("REQUIRED_FIELD_MISSING", undefined, "請選擇支出分類");
  const [category, paymentSource] = await Promise.all([
    prisma.category.findFirst({ where: { id: categoryId, ledgerId, kind: "expense", archivedAt: null } }),
    prisma.paymentSource.findFirst({ where: { id: input.paymentSourceId ?? ledger.defaultPaymentSourceId ?? undefined, ledgerId, archivedAt: null } }),
  ]);
  if (!category) throw new DomainError("CATEGORY_UNAVAILABLE");
  if (!paymentSource) throw new DomainError("PAYMENT_SOURCE_UNAVAILABLE");
  const existingIds = input.shares.flatMap((share) => "counterpartyId" in share.counterparty ? [share.counterparty.counterpartyId] : []);
  if (existingIds.length) {
    const existing = await prisma.counterparty.findMany({ where: { ledgerId, id: { in: existingIds } }, select: { id: true } });
    if (existing.length !== existingIds.length) throw new DomainError("COUNTERPARTY_UNAVAILABLE");
  }
  return createSplitPayment(ledgerId, {
    ...input,
    categoryId,
    categoryName: category.name,
    paymentMethod: input.paymentMethod ?? ledger.defaultPaymentMethod,
    paymentSourceId: paymentSource.id,
    paymentSourceName: paymentSource.name,
  }, eventKey);
}

async function createSplitPayment(ledgerId: string, input: CreateSplitPaymentInput, eventKey?: string) {
  // 分類與來源的顯示名稱可能在重試之間改名，不算內容變更。
  const content = { ...input, categoryName: undefined, paymentSourceName: undefined };
  return writeOnce(ledgerId, eventKey, "POST /split-payments", content, async (tx) => {
    const transaction = await tx.transaction.create({ data: {
      ledgerId,
      kind: "split_payment",
      transactionDate: new Date(`${input.transactionDate}T00:00:00.000Z`),
      title: input.title,
      categoryId: input.categoryId,
      paymentMethod: input.paymentMethod,
      paymentSourceId: input.paymentSourceId,
      note: input.note,
      merchant: input.merchant || null,
      amount: input.selfShare,
      paymentTotal: input.paymentTotal,
      createdVia: "web",
    } });
    const createdShares = [];
    for (const [index, share] of input.shares.entries()) {
      let person;
      if ("counterpartyId" in share.counterparty) {
        person = await tx.counterparty.findFirstOrThrow({ where: { id: share.counterparty.counterpartyId, ledgerId } });
      } else {
        const [timestamp] = await tx.$queryRaw<{ created_at: Date }[]>`SELECT clock_timestamp() AS created_at`;
        person = await tx.counterparty.create({ data: { ledgerId, name: share.counterparty.newName, createdAt: timestamp.created_at } });
      }
      const debt = await tx.debt.create({ data: {
        ledgerId,
        counterpartyId: person.id,
        direction: "advanced",
        originalAmount: share.amount,
        occurredOn: transaction.transactionDate,
        description: input.title,
        sourceTransactionId: transaction.id,
        createdVia: "web",
        createdAt: shareCreatedAt(transaction.createdAt.getTime() + 1, index),
      } });
      createdShares.push({ debtId: debt.id, counterparty: { counterpartyId: person.id, name: person.name }, amount: share.amount });
    }
    return {
      body: {
        transactionId: transaction.id,
        kind: transaction.kind,
        transactionDate: input.transactionDate,
        title: transaction.title,
        selfShare: transaction.amount,
        paymentTotal: transaction.paymentTotal,
        category: { categoryId: input.categoryId, name: input.categoryName },
        paymentSource: { paymentSourceId: input.paymentSourceId, name: input.paymentSourceName },
        shares: createdShares,
      },
      targetType: "transaction",
      targetId: transaction.id,
    };
  });
}

export type UpdateSplitPaymentInput = {
  paymentTotal: number;
  selfShare: number;
  shares: Array<
    | { debtId: string; amount: number }
    | { counterparty: CounterpartyRef; amount: number }
  >;
};

export async function updateSplitPayment(ledgerId: string, transactionId: string, version: number, input: UpdateSplitPaymentInput) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT transaction_id FROM transactions WHERE transaction_id = ${transactionId}::uuid AND ledger_id = ${ledgerId}::uuid FOR UPDATE`;
    const transaction = await tx.transaction.findFirst({ where: { id: transactionId, ledgerId }, ...transactionView });
    if (!transaction) throw new DomainError("RECORD_NOT_FOUND");
    if (transaction.kind !== "split_payment") throw new DomainError("NOT_SPLIT_PAYMENT");
    if (transaction.version !== version) throw new DomainError("VERSION_CONFLICT");
    const refundedTotal = transaction.refunds.reduce((sum, refund) => sum + refund.amount, 0);
    if (input.paymentTotal < refundedTotal) throw new DomainError("AMOUNT_BELOW_REFUNDED");
    if (input.selfShare < transaction.refunds.reduce((sum, refund) => sum + refund.selfAmount, 0)) throw new DomainError("AMOUNT_BELOW_REFUNDED");

    const existingById = new Map(transaction.sourcedDebts.map((debt) => [debt.id, debt]));
    const usedDebtIds = input.shares.flatMap((share) => "debtId" in share ? [share.debtId] : []);
    if (new Set(usedDebtIds).size !== usedDebtIds.length) throw new DomainError("SPLIT_SHARE_AMOUNT_INVALID");
    const keptDebts = new Set<string>();
    for (const share of input.shares) {
      if ("debtId" in share) {
        const debt = existingById.get(share.debtId);
        if (!debt) throw new DomainError("COUNTERPARTY_NOT_FOUND");
        keptDebts.add(debt.id);
        const settled = debt.settlements.reduce((sum, item) => sum + item.amount, 0);
        const offset = debt.allocations.reduce((sum, item) => sum + item.offsetAmount, 0);
        const allocated = debt.allocations.reduce((sum, item) => sum + item.amount, 0);
        if (share.amount < Math.max(settled + offset, allocated)) throw new DomainError("SHARE_BELOW_SETTLED");
      }
    }
    const removed = transaction.sourcedDebts.filter((debt) => !keptDebts.has(debt.id));
    if (removed.some((debt) => debt.settlements.length > 0 || debt.allocations.length > 0)) throw new DomainError("RELATED_DEBT_HAS_SETTLEMENTS");
    const counterpartyIds = input.shares.flatMap((share) => "debtId" in share ? [] : "counterpartyId" in share.counterparty ? [share.counterparty.counterpartyId] : []);
    if (new Set(counterpartyIds).size !== counterpartyIds.length || transaction.sourcedDebts.some((debt) => counterpartyIds.includes(debt.counterpartyId))) throw new DomainError("SPLIT_SHARE_AMOUNT_INVALID");
    if (counterpartyIds.length) {
      const found = await tx.counterparty.findMany({ where: { ledgerId, id: { in: counterpartyIds } }, select: { id: true } });
      if (found.length !== counterpartyIds.length) throw new DomainError("COUNTERPARTY_NOT_FOUND");
    }

    // 新加的對象排在既有對象之後。
    const firstCreatedAt = Math.max(Date.now(), ...transaction.sourcedDebts.map((debt) => debt.createdAt.getTime() + 1));
    for (const [index, share] of input.shares.entries()) {
      if ("debtId" in share) {
        if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
        await tx.debt.update({ where: { id: share.debtId }, data: { originalAmount: share.amount, version: { increment: 1 } } });
      } else {
        let person;
        if ("counterpartyId" in share.counterparty) {
          person = await tx.counterparty.findFirstOrThrow({ where: { id: share.counterparty.counterpartyId, ledgerId } });
        } else {
          const [timestamp] = await tx.$queryRaw<{ created_at: Date }[]>`SELECT clock_timestamp() AS created_at`;
          person = await tx.counterparty.create({ data: { ledgerId, name: share.counterparty.newName, createdAt: timestamp.created_at } });
        }
        if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
        await tx.debt.create({ data: { ledgerId, counterpartyId: person.id, direction: "advanced", originalAmount: share.amount, occurredOn: transaction.transactionDate, description: transaction.title, sourceTransactionId: transaction.id, createdVia: "web", createdAt: shareCreatedAt(firstCreatedAt, index) } });
      }
    }
    if (removed.length) {
      if (takeWriteFault()) throw new DomainError("SERVICE_UNAVAILABLE");
      await tx.debt.deleteMany({ where: { ledgerId, id: { in: removed.map((debt) => debt.id) } } });
    }
    await tx.transaction.update({ where: { id: transactionId }, data: { paymentTotal: input.paymentTotal, amount: input.selfShare, version: { increment: 1 } } });
    return tx.transaction.findFirstOrThrow({ where: { id: transactionId, ledgerId }, ...transactionView });
  });
}
