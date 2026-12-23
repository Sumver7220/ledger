import type { PaymentSource } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { nextSortOrder } from "@/shared/domain/display-order";
import { checkVersion } from "@/shared/server/http/version";

export function toPaymentSourceView(item: PaymentSource) {
  return { paymentSourceId: item.id, name: item.name, sourceType: item.sourceType, archived: !!item.archivedAt, version: item.version };
}

async function nextPaymentSourceSortOrder(ledgerId: string) {
  const sources = await prisma.paymentSource.findMany({ where: { ledgerId }, select: { sortOrder: true } });
  return nextSortOrder(sources.map((item) => item.sortOrder));
}

export async function createPaymentSource(ledgerId: string, input: Pick<PaymentSource, "name" | "sourceType">) {
  return prisma.paymentSource.create({ data: { ledgerId, ...input, sortOrder: await nextPaymentSourceSortOrder(ledgerId) } });
}

/** 找出要修改的付款來源，並確認版本。 */
export async function findPaymentSourceToEdit(ledgerId: string, paymentSourceId: string, version: number | null) {
  const source = await prisma.paymentSource.findFirst({ where: { id: paymentSourceId, ledgerId } });
  if (!source) throw new DomainError("PAYMENT_SOURCE_NOT_FOUND");
  checkVersion(source.version, version);
  return source;
}

/** 改名、封存（archive 為 true）或恢復（false）。已封存的再封存一次不算修改。 */
export async function updatePaymentSource(ledgerId: string, source: PaymentSource, input: { name?: string; archive?: boolean }) {
  if (input.archive === true && source.archivedAt) return source;
  if (input.archive === false && !source.archivedAt) throw new DomainError("PAYMENT_SOURCE_NOT_ARCHIVED");
  return prisma.$transaction(async (tx) => {
    if (input.archive) {
      await tx.ledger.updateMany({ where: { id: ledgerId, defaultPaymentSourceId: source.id }, data: { defaultPaymentSourceId: null, version: { increment: 1 } } });
    }
    return tx.paymentSource.update({
      where: { id: source.id },
      // archive 為 false 表示恢復；封存時清掉的預設值不會跟著回來。
      data: { name: input.name, archivedAt: input.archive === undefined ? undefined : input.archive ? new Date() : null, version: { increment: 1 } },
    });
  });
}
