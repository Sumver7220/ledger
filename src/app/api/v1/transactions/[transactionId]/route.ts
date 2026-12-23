import { z } from "zod";
import { assertNotTripManaged } from "@/features/trips/server/service";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema, paymentMethodSchema } from "@/shared/server/http/schemas";
import { deleteTransaction, updateTransaction } from "@/features/transactions/server/transactions";
import { readTransactionDetail } from "@/features/transactions/server/transaction-detail";

type RouteContext = { params: Promise<{ transactionId: string }> };
const editSchema = z.object({
  kind: z.enum(["income", "expense"]).optional(),
  amount: amountSchema.optional(),
  title: z.string().trim().min(1).max(120).optional(),
  transactionDate: z.iso.date().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  paymentMethod: paymentMethodSchema.nullable().optional(),
  paymentSourceId: z.string().uuid().nullable().optional(),
  // null 或空白表示清除商家。
  merchant: z.string().trim().max(120).nullable().optional().transform((value) => value === "" ? null : value),
  note: z.string().max(500).nullable().optional(),
}).refine((value) => Object.keys(value).length > 0);

export const GET = withLedger(async (request, context, { params }: RouteContext) => {
  const { transactionId } = await params;
  const result = await readTransactionDetail(context.ledger.id, transactionId);
  if (result.error === "ACCESS_DENIED") return jsonError(403, "ACCESS_DENIED", "無權存取此資料");
  if (result.error === "RECORD_NOT_FOUND") return jsonError(404, "RECORD_NOT_FOUND", "紀錄不存在");
  return Response.json(result.transaction, { headers: { ETag: `"${result.transaction.version}"` } });
}, { viewable: true });

export const PATCH = withLedger(async (request, context, { params }: RouteContext) => {
  const { transactionId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, transactionId });
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  const parsed = editSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(422, "VALIDATION_FAILED", "輸入格式不正確");
  return Response.json(await updateTransaction(context.ledger.id, transactionId, version, parsed.data));
});

export const DELETE = withLedger(async (request, context, { params }: RouteContext) => {
  const { transactionId } = await params;
  await assertNotTripManaged({ ledgerId: context.ledger.id, transactionId });
  if (!z.string().uuid().safeParse(transactionId).success) return jsonError(422, "TARGET_REQUIRED", "未指定目標紀錄");
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  if (!Number.isInteger(version)) return jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");
  await deleteTransaction(context.ledger.id, transactionId, version);
  return new Response(null, { status: 204 });
});
