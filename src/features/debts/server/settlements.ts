import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/server/db/prisma";
import { DomainError } from "@/shared/domain/errors";
import { writeOnce } from "@/shared/server/idempotent-write";
import { debtBalance } from "@/features/debts/domain/debt-balance";
import { debtDetail } from "./debt-detail";

const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);
const exceedsRemaining = (remainingAmount: number) =>
  new DomainError("EXCEEDS_REMAINING", { remainingAmount }, `超過剩餘金額（剩餘 ${remainingAmount.toLocaleString("en-US")}）`);

async function lockDebt(tx: Prisma.TransactionClient, ledgerId: string, debtId: string) {
  await tx.$queryRaw`SELECT debt_id FROM debts WHERE ledger_id = ${ledgerId}::uuid AND debt_id = ${debtId}::uuid FOR UPDATE`;
}

/** 結清往來的一部分或全部。 */
export async function recordSettlement(ledgerId: string, debtId: string, input: { amount: number; settledOn: string }, eventKey?: string) {
  return writeOnce(ledgerId, eventKey, "POST /settlements", { debtId, ...input }, async (tx) => {
    await lockDebt(tx, ledgerId, debtId);
    const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId, direction: { in: ["lent", "borrowed", "advanced", "paid_by_other", "refund_payable"] } }, include: { settlements: true, allocations: true } });
    if (!debt) throw new DomainError("DEBT_NOT_FOUND");
    const { remainingAmount } = debtBalance(debt.originalAmount, debt.settlements, debt.allocations);
    if (input.amount > remainingAmount) throw exceedsRemaining(remainingAmount);
    const settlement = await tx.settlement.create({ data: { ledgerId, debtId, settledOn: dateOnly(input.settledOn), amount: input.amount, createdVia: "web" } });
    await tx.debt.update({ where: { id: debt.id }, data: { version: { increment: 1 } } });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    const detail = await debtDetail(ledgerId, debtId, tx);
    return { body: JSON.parse(JSON.stringify(detail)) as Prisma.InputJsonValue, targetType: "settlement", targetId: settlement.id };
  });
}

export async function editSettlement(ledgerId: string, debtId: string, settlementId: string, version: number, input: { amount?: number; settledOn?: string }) {
  await prisma.$transaction(async (tx) => {
    await lockDebt(tx, ledgerId, debtId);
    const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId }, include: { settlements: true, allocations: true } });
    if (!debt) throw new DomainError("DEBT_NOT_FOUND");
    if (debt.version !== version) throw new DomainError("VERSION_CONFLICT");
    const settlement = debt.settlements.find((item) => item.id === settlementId);
    if (!settlement) throw new DomainError("SETTLEMENT_NOT_FOUND");
    const otherSettlements = debt.settlements.filter((item) => item.id !== settlementId);
    const { remainingAmount: maximum } = debtBalance(debt.originalAmount, otherSettlements, debt.allocations);
    const { remainingAmount: remainingBefore } = debtBalance(debt.originalAmount, debt.settlements, debt.allocations);
    const amount = input.amount ?? settlement.amount;
    if (amount > maximum) throw exceedsRemaining(remainingBefore);
    await tx.settlement.update({ where: { id: settlement.id }, data: { amount, settledOn: input.settledOn ? dateOnly(input.settledOn) : undefined } });
    await tx.debt.update({ where: { id: debt.id }, data: { version: { increment: 1 } } });
  });
  return debtDetail(ledgerId, debtId);
}

export async function deleteSettlement(ledgerId: string, debtId: string, settlementId: string, version: number) {
  await prisma.$transaction(async (tx) => {
    await lockDebt(tx, ledgerId, debtId);
    const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId } });
    if (!debt) throw new DomainError("DEBT_NOT_FOUND");
    if (debt.version !== version) throw new DomainError("VERSION_CONFLICT");
    const settlement = await tx.settlement.findFirst({ where: { id: settlementId, debtId, ledgerId } });
    if (!settlement) throw new DomainError("SETTLEMENT_NOT_FOUND");
    await tx.settlement.delete({ where: { id: settlement.id } });
    await tx.debt.update({ where: { id: debt.id }, data: { version: { increment: 1 } } });
  });
  return debtDetail(ledgerId, debtId);
}
