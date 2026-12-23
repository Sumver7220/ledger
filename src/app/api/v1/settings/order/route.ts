import { z } from "zod";
import { ORDER_LISTS } from "@/shared/domain/display-order";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { getSettingsView, saveDisplayOrder } from "@/features/settings/server/settings";

const schema = z.object({
  list: z.enum(ORDER_LISTS),
  ids: z.array(z.string().min(1).max(64)).max(500),
}).strict();

export const PUT = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "輸入格式不正確");
  const result = await saveDisplayOrder(context.ledger.id, parsed.data.list, parsed.data.ids);
  if (result === "ORDER_MISMATCH") return jsonError(409, "ORDER_MISMATCH", "清單已經變動，請重新載入後再排一次");
  return Response.json(await getSettingsView(context.ledger.id));
});
