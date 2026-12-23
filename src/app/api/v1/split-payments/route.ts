import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountOrZeroSchema, amountSchema, paymentMethodSchema } from "@/shared/server/http/schemas";
import { prisma } from "@/shared/server/db/prisma";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { createSplitPayment } from "@/features/transactions/server/split-payments";

const counterparty = z.union([
  z.object({ counterpartyId: z.string().uuid() }).strict(),
  z.object({ newName: z.string().trim().min(1).max(80) }).strict(),
]);
const schema = z.object({
  paymentTotal: amountSchema, selfShare: amountOrZeroSchema,
  shares: z.array(z.object({ counterparty, amount: amountSchema })).min(1),
  title: z.string().trim().min(1).max(120), transactionDate: z.iso.date(), categoryId: z.string().uuid().optional(),
  paymentMethod: paymentMethodSchema.optional(),
  paymentSourceId: z.string().uuid().optional(), merchant: z.string().trim().max(120).optional(), note: z.string().max(500).optional(),
});

export const POST = withLedger(async (request, context) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "shares" && issue.path.length === 1 && issue.code === "too_small")) {
      return jsonError(422, "SPLIT_SHARE_REQUIRED", "至少需一位代墊對象");
    }
    if (parsed.error.issues.some((issue) => issue.path[0] === "shares" && issue.path.includes("amount"))) {
      return jsonError(422, "SPLIT_SHARE_AMOUNT_INVALID", "分攤金額不正確");
    }
    return jsonError(422, "VALIDATION_FAILED", "請檢查代墊對象、分攤金額與付款資料");
  }
  const input = parsed.data;
  if (input.paymentTotal !== input.selfShare + input.shares.reduce((sum, share) => sum + share.amount, 0)) return jsonError(422, "SPLIT_TOTAL_MISMATCH", "分攤合計不等於付款合計");
  if (new Set(input.shares.flatMap((share) => "counterpartyId" in share.counterparty ? [share.counterparty.counterpartyId] : [])).size !== input.shares.filter((share) => "counterpartyId" in share.counterparty).length) return jsonError(422, "SPLIT_SHARE_AMOUNT_INVALID", "同一代墊對象只能出現一次");

  const categoryId = input.categoryId ?? context.ledger.defaultCategoryId;
  if (!categoryId) return jsonError(422, "REQUIRED_FIELD_MISSING", "請選擇支出分類");
  const [category, paymentSource] = await Promise.all([
    prisma.category.findFirst({ where: { id: categoryId, ledgerId: context.ledger.id, kind: "expense", archivedAt: null } }),
    prisma.paymentSource.findFirst({ where: { id: input.paymentSourceId ?? context.ledger.defaultPaymentSourceId ?? undefined, ledgerId: context.ledger.id, archivedAt: null } }),
  ]);
  if (!category) return jsonError(422, "CATEGORY_UNAVAILABLE", "分類不可用");
  if (!paymentSource) return jsonError(422, "PAYMENT_SOURCE_UNAVAILABLE", "付款來源不可用");
  const existingIds = input.shares.flatMap((share) => "counterpartyId" in share.counterparty ? [share.counterparty.counterpartyId] : []);
  if (existingIds.length) {
    const existing = await prisma.counterparty.findMany({ where: { ledgerId: context.ledger.id, id: { in: existingIds } }, select: { id: true } });
    if (existing.length !== existingIds.length) return jsonError(422, "COUNTERPARTY_UNAVAILABLE", "代墊對象不可用");
  }

  const result = await createSplitPayment(context.ledger.id, {
    ...input,
    categoryId,
    categoryName: category.name,
    paymentMethod: input.paymentMethod ?? context.ledger.defaultPaymentMethod,
    paymentSourceId: paymentSource.id,
    paymentSourceName: paymentSource.name,
  }, request.headers.get("idempotency-key") ?? undefined);
  return idempotentResponse(result);
});
