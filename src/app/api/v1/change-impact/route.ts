import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { readTransactionDeleteImpact } from "@/features/transactions/server/transaction-delete-impact";
import { readDebtDeleteImpact } from "@/features/debts/server/debt-delete-impact";

const schema = z.discriminatedUnion("targetType", [
  z.object({ targetType: z.literal("transaction"), targetId: z.string().uuid(), action: z.literal("delete") }),
  z.object({ targetType: z.literal("debt"), targetId: z.string().uuid(), action: z.literal("delete") }),
]);

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "TARGET_REQUIRED", "變更目標不正確");

  const impact = parsed.data.targetType === "transaction"
    ? await readTransactionDeleteImpact(context.ledger.id, parsed.data.targetId)
    : await readDebtDeleteImpact(context.ledger.id, parsed.data.targetId);
  if (!impact) return jsonError(404, "RECORD_NOT_FOUND", "紀錄不存在");
  return Response.json(impact);
});
