import { z } from "zod";
import { assertNotTripManaged } from "@/features/trips/server/service";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { debtDetail } from "@/features/debts/server/debt-detail";
import { debtBalance } from "@/features/debts/domain/debt-balance";
import { idempotentResponse, writeOnce } from "@/shared/server/idempotent-write";
import type { Prisma } from "@/generated/prisma/client";

// 拒絕時要讓交易回滾，也不能留下收據，所以用例外帶出回應。
class SettlementRejected extends Error {
  constructor(readonly response: Response) {
    super("settlement rejected");
  }
}

const schema = z.object({ amount: amountSchema, settledOn: z.iso.date() });
export const POST = withLedger(async (request, context, { params }: { params: Promise<{ debtId: string }> }) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請輸入有效金額與日期");
  const { debtId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  if (!z.string().uuid().safeParse(debtId).success) return jsonError(422, "TARGET_REQUIRED", "未指定目標紀錄");
  const eventKey = request.headers.get("idempotency-key") ?? undefined;
  try {
    return idempotentResponse(await writeOnce(context.ledger.id, eventKey, "POST /settlements", { debtId, ...parsed.data }, async (tx) => {
      await tx.$queryRaw`SELECT debt_id FROM debts WHERE ledger_id = ${context.ledger.id}::uuid AND debt_id = ${debtId}::uuid FOR UPDATE`;
      const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId: context.ledger.id, direction: { in: ["lent", "borrowed", "advanced", "paid_by_other", "refund_payable"] } }, include: { settlements: true, allocations: true } });
      if (!debt) throw new SettlementRejected(jsonError(404, "DEBT_NOT_FOUND", "往來不存在"));
      const { remainingAmount: remaining } = debtBalance(debt.originalAmount, debt.settlements, debt.allocations);
      if (parsed.data.amount > remaining) throw new SettlementRejected(Response.json({ error: { code: "EXCEEDS_REMAINING", message: `超過剩餘金額（剩餘 ${remaining.toLocaleString("en-US")}）`, details: { remainingAmount: remaining } } }, { status: 422 }));
      const settlement = await tx.settlement.create({ data: { ledgerId: context.ledger.id, debtId, settledOn: new Date(`${parsed.data.settledOn}T00:00:00.000Z`), amount: parsed.data.amount, createdVia: "web" } });
      await tx.debt.update({ where: { id: debt.id }, data: { version: { increment: 1 } } });
      // 回應要在交易內算好並存進收據，重送時才能回傳完全相同的內容。
      const detail = await debtDetail(context.ledger.id, debtId, tx);
      return { body: JSON.parse(JSON.stringify(detail)) as Prisma.InputJsonValue, targetType: "settlement", targetId: settlement.id };
    }));
  } catch (error) {
    if (error instanceof SettlementRejected) return error.response;
    throw error;
  }
});
