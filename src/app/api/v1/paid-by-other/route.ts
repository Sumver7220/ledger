import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { recordPaidByOther } from "@/features/transactions/server/transactions";

const payerSchema = z.union([z.object({ counterpartyId: z.string().uuid() }).strict(), z.object({ newName: z.string().trim().min(1).max(80) }).strict()]);
const schema = z.object({ payer: payerSchema, amount: amountSchema, title: z.string().trim().min(1).max(120), transactionDate: z.iso.date(), categoryId: z.string().uuid().optional(), merchant: z.string().trim().max(120).optional(), note: z.string().max(500).optional() });

export const POST = withLedger(async (request, context) => {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null || !Object.hasOwn(body, "payer")) {
    return jsonError(422, "PAYER_REQUIRED", "缺少代付對象");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "amount")) {
      return jsonError(422, "AMOUNT_INVALID", "金額需為大於 0 的整數元");
    }
    return jsonError(422, "REQUIRED_FIELD_MISSING", "缺少必填欄位");
  }
  return idempotentResponse(await recordPaidByOther(context.ledger, parsed.data, request.headers.get("idempotency-key") ?? undefined));
});
