import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { updatePaymentSource } from "@/features/settings/server/settings";

type RouteContext = { params: Promise<{ paymentSourceId: string }> };
const schema = z.object({ name: z.string().trim().min(1).max(40).optional(), archive: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0);

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { paymentSourceId } = await params;
  const source = await prisma.paymentSource.findFirst({ where: { id: paymentSourceId, ledgerId: context.ledger.id } });
  if (!source) return jsonError(404, "PAYMENT_SOURCE_NOT_FOUND", "付款來源不存在");
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  if (source.version !== version) return jsonError(409, "VERSION_CONFLICT", "資料已被其他入口更新");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "PAYMENT_SOURCE_NAME_REQUIRED", "缺少付款來源名稱");
  const input = parsed.data;
  if (input.archive === true && source.archivedAt) return Response.json({ paymentSourceId: source.id, name: source.name, sourceType: source.sourceType, archived: true, version: source.version });
  if (input.archive === false && !source.archivedAt) return jsonError(409, "PAYMENT_SOURCE_NOT_ARCHIVED", "付款來源沒有封存");
  const updated = await updatePaymentSource(context.ledger.id, source.id, input);
  return Response.json({ paymentSourceId: updated.id, name: updated.name, sourceType: updated.sourceType, archived: !!updated.archivedAt, version: updated.version });
});
