import { z } from "zod";
import { jsonError } from "@/shared/server/http/json-error";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { recordSettlement } from "@/features/debts/server/settlements";
import { assertNotTripManaged } from "@/features/trips/server/postings";

const schema = z.object({ amount: amountSchema, settledOn: z.iso.date() });

export const POST = withLedger(async (request, context, { params }: { params: Promise<{ debtId: string }> }) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請輸入有效金額與日期");
  const { debtId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, debtId });
  if (!z.string().uuid().safeParse(debtId).success) return jsonError(422, "TARGET_REQUIRED", "未指定目標紀錄");
  return idempotentResponse(await recordSettlement(context.ledger.id, debtId, parsed.data, request.headers.get("idempotency-key") ?? undefined));
});
