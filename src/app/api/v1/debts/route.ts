import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { amountSchema } from "@/shared/server/http/schemas";
import { debtBoard, filterDebtBoard } from "@/features/debts/server/debt-board";
import { idempotentResponse } from "@/shared/server/idempotent-write";
import { recordLoan } from "@/features/debts/server/debts";

const counterpartySchema = z.union([z.object({ counterpartyId: z.string().uuid() }).strict(), z.object({ newName: z.string().trim().min(1).max(80) }).strict()]);
const schema = z.object({ counterparty: counterpartySchema, direction: z.enum(["lent", "borrowed"]), originalAmount: amountSchema, occurredOn: z.iso.date(), dueOn: z.iso.date().optional(), description: z.string().trim().max(200).optional() });

export const GET = withLedger(async (request, context) => {
  const params = new URL(request.url).searchParams;
  const counterpartyId = params.get("counterpartyId");
  const status = params.get("status");
  const effectiveStatus = status ?? "open";
  if (!["open", "settled", "all"].includes(effectiveStatus)) return jsonError(422, "FILTER_INVALID", "篩選條件不正確");
  const board = await debtBoard(context.ledger.id);
  if (!counterpartyId && !status) return Response.json(board);
  return Response.json(filterDebtBoard(board, { counterpartyId, status: effectiveStatus as "open" | "settled" | "all" }));
});

export const POST = withLedger(async (request, context) => {
  const body: unknown = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const record = typeof body === "object" && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {};
    if (!Object.hasOwn(record, "counterparty") || !Object.hasOwn(record, "direction")) {
      return jsonError(422, "COUNTERPARTY_OR_DIRECTION_REQUIRED", "缺少對象或方向");
    }
    if (parsed.error.issues.some((issue) => issue.path[0] === "originalAmount")) {
      return jsonError(422, "AMOUNT_INVALID", "金額需為大於 0 的整數元");
    }
    return jsonError(422, "VALIDATION_FAILED", "請檢查對象、日期與金額");
  }
  return idempotentResponse(await recordLoan(context.ledger.id, parsed.data, request.headers.get("idempotency-key") ?? undefined));
});
