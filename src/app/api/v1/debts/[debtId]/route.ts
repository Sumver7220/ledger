import { z } from "zod";
import { assertNotTripManaged } from "@/features/trips/server/postings";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { debtDetail } from "@/features/debts/server/debt-detail";
import { deleteManualDebt, updateManualDebt } from "@/features/debts/server/debts";
import { requireVersion } from "@/shared/server/http/version";

type RouteContext = { params: Promise<{ debtId: string }> };
const editSchema = z.object({
  counterpartyId: z.string().uuid().optional(),
  originalAmount: amountSchema.optional(),
  occurredOn: z.iso.date().optional(),
  dueOn: z.iso.date().nullable().optional(),
  description: z.string().trim().max(200).nullable().optional(),
}).refine((value) => Object.keys(value).length > 0);

export const GET = withLedger(async (request, context, { params }: RouteContext) => {
  const { debtId } = await params;
  const debt = await debtDetail(context.ledger.id, debtId);
  if (!debt) return jsonError(404, "DEBT_NOT_FOUND", "往來不存在");
  return Response.json(debt);
});

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { debtId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  const version = requireVersion(request);
  const parsed = editSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "輸入金額或日期不正確");
  const result = await updateManualDebt(context.ledger.id, debtId, version, parsed.data);
  if (result.error) return jsonError(result.error.status, result.error.code, result.error.message);
  return Response.json(await debtDetail(context.ledger.id, debtId));
});

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const { debtId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  const version = requireVersion(request);
  const result = await deleteManualDebt(context.ledger.id, debtId, version);
  if (result.error) return jsonError(result.error.status, result.error.code, result.error.message);
  return new Response(null, { status: 204 });
});
