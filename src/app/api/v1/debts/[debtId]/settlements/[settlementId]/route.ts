import { z } from "zod";
import { assertNotTripManaged } from "@/features/trips/server/service";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { prisma } from "@/shared/server/db/prisma";
import { debtDetail } from "@/features/debts/server/debt-detail";
import { debtBalance } from "@/features/debts/domain/debt-balance";

type RouteContext = { params: Promise<{ debtId: string; settlementId: string }> };
const schema = z.object({ amount: amountSchema.optional(), settledOn: z.iso.date().optional() }).refine((value) => Object.keys(value).length > 0);
const versionFrom = (request: Request) => Number(request.headers.get("if-match")?.replaceAll('"', ""));

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { debtId, settlementId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  const version = versionFrom(request);
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "請輸入有效金額或日期");
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT debt_id FROM debts WHERE ledger_id = ${context.ledger.id}::uuid AND debt_id = ${debtId}::uuid FOR UPDATE`;
    const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId: context.ledger.id }, include: { settlements: true, allocations: true } });
    if (!debt) return { error: jsonError(404, "DEBT_NOT_FOUND", "往來不存在") };
    if (debt.version !== version) return { error: jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新") };
    const settlement = debt.settlements.find((item) => item.id === settlementId);
    if (!settlement) return { error: jsonError(404, "SETTLEMENT_NOT_FOUND", "結清紀錄不存在") };
    const otherSettlements = debt.settlements.filter((item) => item.id !== settlementId);
    const { remainingAmount: maximum } = debtBalance(debt.originalAmount, otherSettlements, debt.allocations);
    const { remainingAmount: remainingBefore } = debtBalance(debt.originalAmount, debt.settlements, debt.allocations);
    const amount = parsed.data.amount ?? settlement.amount;
    if (amount > maximum) return { error: Response.json({ error: { code: "EXCEEDS_REMAINING", message: `超過剩餘金額（剩餘 ${remainingBefore.toLocaleString("en-US")}）`, details: { remainingAmount: remainingBefore } } }, { status: 422 }) };
    await tx.settlement.update({ where: { id: settlement.id }, data: { amount, settledOn: parsed.data.settledOn ? new Date(`${parsed.data.settledOn}T00:00:00.000Z`) : undefined } });
    await tx.debt.update({ where: { id: debt.id }, data: { version: { increment: 1 } } });
    return { debtId };
  });
  if (result.error) return result.error;
  return Response.json(await debtDetail(context.ledger.id, debtId));
});

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const { debtId, settlementId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  const version = versionFrom(request);
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT debt_id FROM debts WHERE ledger_id = ${context.ledger.id}::uuid AND debt_id = ${debtId}::uuid FOR UPDATE`;
    const debt = await tx.debt.findFirst({ where: { id: debtId, ledgerId: context.ledger.id } });
    if (!debt) return { error: jsonError(404, "DEBT_NOT_FOUND", "往來不存在") };
    if (debt.version !== version) return { error: jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新") };
    const settlement = await tx.settlement.findFirst({ where: { id: settlementId, debtId, ledgerId: context.ledger.id } });
    if (!settlement) return { error: jsonError(404, "SETTLEMENT_NOT_FOUND", "結清紀錄不存在") };
    await tx.settlement.delete({ where: { id: settlement.id } });
    await tx.debt.update({ where: { id: debt.id }, data: { version: { increment: 1 } } });
    return { debtId };
  });
  if (result.error) return result.error;
  return Response.json(await debtDetail(context.ledger.id, debtId));
});
