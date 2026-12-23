import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { prisma } from "@/shared/server/db/prisma";
import { nextPaymentSourceSortOrder } from "@/features/settings/server/settings";

const schema = z.object({ name: z.string().trim().min(1).max(40), sourceType: z.enum(["cash", "credit_card", "bank_account", "e_wallet", "other"]) });

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "PAYMENT_SOURCE_NAME_REQUIRED", "缺少付款來源名稱");
  const source = await prisma.paymentSource.create({ data: { ledgerId: context.ledger.id, ...parsed.data, sortOrder: await nextPaymentSourceSortOrder(context.ledger.id) } });
  return Response.json({ paymentSourceId: source.id, name: source.name, sourceType: source.sourceType, archived: false, version: source.version }, { status: 201 });
});
