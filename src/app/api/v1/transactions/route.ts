import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema, paymentMethodSchema } from "@/shared/server/http/schemas";
import { recordTransaction } from "@/features/transactions/server/transactions";

const inputSchema = z.object({
  kind: z.enum(["income", "expense"]),
  amount: amountSchema,
  title: z.string().trim().min(1).max(120),
  transactionDate: z.iso.date(),
  categoryId: z.string().uuid().optional(),
  paymentMethod: paymentMethodSchema.optional(),
  paymentSourceId: z.string().uuid().optional(),
  // 商家選填；空白視為沒有商家。
  merchant: z.string().trim().max(120).optional().transform((value) => value || undefined),
  note: z.string().max(500).optional(),
});

export const POST = withLedger(async (request, context) => {
  const body: unknown = await request.json().catch(() => null);
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) {
    const requiredFields = ["kind", "amount", "title", "transactionDate"];
    const record = typeof body === "object" && body !== null && !Array.isArray(body)
      ? body as Record<string, unknown>
      : {};
    if (requiredFields.some((field) => !Object.hasOwn(record, field))) {
      return jsonError(422, "REQUIRED_FIELD_MISSING", "缺少必填欄位");
    }
    if (parsed.error.issues.some((issue) => issue.path[0] === "amount")) {
      return jsonError(422, "AMOUNT_INVALID", "金額需為大於 0 的整數元");
    }
    return jsonError(422, "VALIDATION_FAILED", "請檢查必填欄位與金額");
  }

  const result = await recordTransaction(context.ledger, parsed.data, request.headers.get("idempotency-key") ?? undefined);
  if ("error" in result) {
    if (result.error.retryable) return Response.json({ error: { code: result.error.code, message: result.error.message, retryable: true } }, { status: result.error.status });
    return jsonError(result.error.status ?? 422, result.error.code, result.error.message);
  }
  if ("replay" in result) return Response.json(result.replay.body, { status: result.replay.status, headers: { "Idempotent-Replayed": "true" } });
  return Response.json(result.transaction, { status: 201 });
});
