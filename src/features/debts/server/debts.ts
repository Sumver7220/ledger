import { prisma } from "@/shared/server/db/prisma";
import { debtBalance } from "@/features/debts/domain/debt-balance";
import { debtBoard } from "./debt-board";
import { writeOnce } from "@/shared/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";

type CounterpartyInput = { counterpartyId: string } | { newName: string };

export type RecordLoanInput = {
  counterparty: CounterpartyInput;
  direction: "lent" | "borrowed";
  originalAmount: number;
  occurredOn: string;
  dueOn?: string;
  description?: string;
};

export async function recordLoan(ledgerId: string, input: RecordLoanInput, eventKey?: string) {
  if ("counterpartyId" in input.counterparty) {
    const counterparty = await prisma.counterparty.findFirst({ where: { id: input.counterparty.counterpartyId, ledgerId } });
    if (!counterparty) return { error: { status: 422, code: "COUNTERPARTY_NOT_FOUND", message: "找不到往來對象" } } as const;
  }
  return writeOnce(ledgerId, eventKey, "POST /debts", input, async (tx) => {
    let counterpartyId: string;
    if ("counterpartyId" in input.counterparty) {
      counterpartyId = input.counterparty.counterpartyId;
    } else {
      const [timestamp] = await tx.$queryRaw<{ created_at: Date }[]>`SELECT clock_timestamp() AS created_at`;
      const counterparty = await tx.counterparty.create({ data: { ledgerId, name: input.counterparty.newName, createdAt: timestamp.created_at } });
      counterpartyId = counterparty.id;
    }
    const debt = await tx.debt.create({
      data: {
        ledgerId,
        counterpartyId,
        direction: input.direction,
        originalAmount: input.originalAmount,
        occurredOn: new Date(`${input.occurredOn}T00:00:00.000Z`),
        dueOn: input.dueOn ? new Date(`${input.dueOn}T00:00:00.000Z`) : null,
        description: input.description || null,
        createdVia: "web",
      },
    });
    // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
    const board = await debtBoard(ledgerId, tx);
    const item = [...board.receivable.items, ...board.payable.items].find((candidate) => candidate.debtId === debt.id);
    return { body: JSON.parse(JSON.stringify(item)) as Prisma.InputJsonValue, targetType: "debt", targetId: debt.id };
  });
}

type ManualDebtInput = {
  counterpartyId?: string;
  originalAmount?: number;
  occurredOn?: string;
  dueOn?: string | null;
  description?: string | null;
};

type MutationError = { status: number; code: string; message: string };

export async function updateManualDebt(ledgerId: string, debtId: string, version: number, input: ManualDebtInput) {
  if (input.counterpartyId) {
    const counterparty = await prisma.counterparty.findFirst({ where: { id: input.counterpartyId, ledgerId } });
    if (!counterparty) return { error: { status: 422, code: "COUNTERPARTY_NOT_FOUND", message: "找不到往來對象" } satisfies MutationError };
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT debt_id FROM debts WHERE ledger_id = ${ledgerId}::uuid AND debt_id = ${debtId}::uuid FOR UPDATE`;
    const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId }, include: { settlements: true, allocations: true } });
    if (!debt) return { error: { status: 404, code: "DEBT_NOT_FOUND", message: "找不到這筆往來款" } satisfies MutationError };
    if (debt.version !== version) return { error: { status: 409, code: "VERSION_CONFLICT", message: "資料已被其他入口更新" } satisfies MutationError };
    if (debt.sourceTransactionId || debt.sourceRefundId || !["lent", "borrowed"].includes(debt.direction)) {
      return { error: { status: 409, code: "DEBT_MANAGED_BY_SOURCE", message: "請由原付款修改" } satisfies MutationError };
    }
    const committed = debt.originalAmount - debtBalance(debt.originalAmount, debt.settlements, debt.allocations).remainingAmount;
    const originalAmount = input.originalAmount ?? debt.originalAmount;
    if (originalAmount < committed) return { error: { status: 409, code: "PRINCIPAL_BELOW_SETTLED", message: "原始金額不可小於已結清金額" } satisfies MutationError };
    await tx.debt.update({ where: { id: debt.id }, data: {
      counterpartyId: input.counterpartyId,
      originalAmount: input.originalAmount,
      occurredOn: input.occurredOn ? new Date(`${input.occurredOn}T00:00:00.000Z`) : undefined,
      dueOn: input.dueOn === undefined ? undefined : input.dueOn ? new Date(`${input.dueOn}T00:00:00.000Z`) : null,
      description: input.description,
      version: { increment: 1 },
    } });
    return { ok: true as const };
  });
}

export async function deleteManualDebt(ledgerId: string, debtId: string, version: number) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT debt_id FROM debts WHERE ledger_id = ${ledgerId}::uuid AND debt_id = ${debtId}::uuid FOR UPDATE`;
    const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId }, include: { settlements: true, allocations: true } });
    if (!debt) return { error: { status: 404, code: "DEBT_NOT_FOUND", message: "找不到這筆往來款" } satisfies MutationError };
    if (debt.version !== version) return { error: { status: 409, code: "VERSION_CONFLICT", message: "資料已被其他入口更新" } satisfies MutationError };
    if (debt.sourceTransactionId || debt.sourceRefundId || !["lent", "borrowed"].includes(debt.direction)) {
      return { error: { status: 409, code: "DEBT_MANAGED_BY_SOURCE", message: "請由原付款修改" } satisfies MutationError };
    }
    if (debt.settlements.length > 0 || debt.allocations.some((item) => item.offsetAmount > 0)) {
      return { error: { status: 409, code: "DEBT_DELETE_BLOCKED_BY_SETTLEMENTS", message: "已有結清紀錄，不可刪除" } satisfies MutationError };
    }
    await tx.debt.delete({ where: { id: debt.id } });
    return { ok: true as const };
  });
}
