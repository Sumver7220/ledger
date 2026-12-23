import { z } from "zod";
import { assertNotTripManaged } from "@/features/trips/server/service";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountOrZeroSchema, amountSchema } from "@/shared/server/http/schemas";
import { toTransactionSummary } from "@/features/transactions/server/transaction-view";
import { updateSplitPayment } from "@/features/transactions/server/split-payments";

type RouteContext = { params: Promise<{ transactionId: string }> };
const counterparty = z.union([z.object({ counterpartyId: z.string().uuid() }).strict(), z.object({ newName: z.string().trim().min(1).max(80) }).strict()]);
const schema = z.object({
  paymentTotal: amountSchema, selfShare: amountOrZeroSchema,
  shares: z.array(z.union([
    z.object({ debtId: z.string().uuid(), amount: z.number().int().min(1) }).strict(),
    z.object({ counterparty, amount: z.number().int().min(1) }).strict(),
  ])).min(1),
});

async function readVersion(request: Request) { const version = Number(request.headers.get("if-match")?.replaceAll('"', "")); return Number.isInteger(version) ? version : null; }

export const PUT = withLedger(async (request, context, { params }: RouteContext) => {
  const version = await readVersion(request);
  if (version === null) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "請檢查代墊分攤與付款總額");
  const input = parsed.data, { transactionId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, transactionId });
  if (input.paymentTotal !== input.selfShare + input.shares.reduce((sum, share) => sum + share.amount, 0)) return jsonError(422, "SPLIT_TOTAL_MISMATCH", "分攤合計不等於付款合計");
  const updated = await updateSplitPayment(context.ledger.id, transactionId, version, input);
  return Response.json(toTransactionSummary(updated));
});
