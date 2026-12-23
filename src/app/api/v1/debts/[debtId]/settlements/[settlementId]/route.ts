import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { requireVersion } from "@/shared/server/http/version";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { deleteSettlement, editSettlement } from "@/features/debts/server/settlements";
import { assertNotTripManaged } from "@/features/trips/server/postings";

type RouteContext = { params: Promise<{ debtId: string; settlementId: string }> };
const schema = z.object({ amount: amountSchema.optional(), settledOn: z.iso.date().optional() }).refine((value) => Object.keys(value).length > 0);

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { debtId, settlementId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  const version = requireVersion(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "AMOUNT_INVALID", "請輸入有效金額或日期");
  return Response.json(await editSettlement(context.ledger.id, debtId, settlementId, version, parsed.data));
});

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const { debtId, settlementId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  return Response.json(await deleteSettlement(context.ledger.id, debtId, settlementId, requireVersion(request)));
});
