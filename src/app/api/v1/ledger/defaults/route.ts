import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { paymentMethodSchema } from "@/shared/server/http/schemas";
import { getSettingsView, updateLedgerDefaults } from "@/features/settings/server/settings";

const schema = z.object({
  defaultCategoryId: z.string().uuid().nullable(),
  defaultPaymentMethod: paymentMethodSchema.nullable(),
  defaultPaymentSourceId: z.string().uuid().nullable(),
}).strict();

export const PUT = withLedger(async (request, context) => {

  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "輸入格式不正確");
  const input = parsed.data;

  const result = await updateLedgerDefaults(context.ledger.id, version, input);

  if (result === "VERSION_CONFLICT") return jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新");
  if (result === "DEFAULTS_UNAVAILABLE") return jsonError(422, "DEFAULTS_UNAVAILABLE", "預設值不可用");
  return Response.json(await getSettingsView(context.ledger.id));
});
