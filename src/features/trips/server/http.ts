import { z } from "zod";
import { amountSchema } from "@/shared/server/http/schemas";
import { DomainError } from "@/shared/domain/errors";
import { parseForeignCents, TRIP_CATEGORIES } from "@/features/trips/domain/trip-math";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { writeOnce, idempotentResponse } from "@/shared/server/idempotent-write";
import { prisma } from "@/shared/server/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { getTripView, type ExpenseInput, type ExchangeInput, type TripViewer } from "./service";

export type TripRouteContext = { params: Promise<{ tripId: string; tripExchangeId?: string; tripExpenseId?: string }> };

export const viewerOf = (context: { user: { id: string }; ledger: { id: string } }): TripViewer => ({ userId: context.user.id, ledgerId: context.ledger.id });

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}

export function readVersion(request: Request) {
  const version = Number(request.headers.get("if-match")?.replaceAll('"', ""));
  return Number.isInteger(version) ? version : null;
}

export const preconditionRequired = () => jsonError(428, "PRECONDITION_REQUIRED", "缺少版本資訊，請重新載入");

export const counterpartySchema = z.union([
  z.object({ counterpartyId: z.string().uuid() }).strict(),
  z.object({ newName: z.string().trim().min(1).max(80) }).strict(),
]);
const tripCategorySchema = z.enum(TRIP_CATEGORIES as [typeof TRIP_CATEGORIES[number], ...typeof TRIP_CATEGORIES[number][]]);
export const mappingItemSchema = z.object({ tripCategory: tripCategorySchema, categoryId: z.string().uuid() });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const has = (body: Record<string, unknown>, key: string) => body[key] !== undefined && body[key] !== null && body[key] !== "";

function foreignCents(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") throw new DomainError("FOREIGN_AMOUNT_INVALID");
  const cents = parseForeignCents(String(value));
  if (cents === null) throw new DomainError("FOREIGN_AMOUNT_INVALID");
  return cents;
}

function twdAmount(value: unknown) {
  if (!amountSchema.safeParse(value).success) throw new DomainError("AMOUNT_INVALID");
  return value as number;
}

const expenseShape = z.object({
  spentOn: z.iso.date(),
  title: z.string().trim().min(1).max(120),
  tripCategory: tripCategorySchema,
  method: z.enum(["card", "cash", "twd"]),
  payer: z.enum(["owner", "companion"]),
  split: z.enum(["equal", "owner", "companion"]),
  paymentSourceId: z.string().uuid().optional(),
  merchant: z.string().max(120).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});

/** 旅行支出輸入：缺少必填欄位、金額不正確各回對應錯誤；依付款方式需要哪些金額由服務檢查。 */
export function parseExpense(body: unknown): ExpenseInput {
  if (!isRecord(body)) throw new DomainError("REQUIRED_FIELD_MISSING");
  for (const key of ["spentOn", "title", "tripCategory", "method", "payer", "split"]) if (!has(body, key)) throw new DomainError("REQUIRED_FIELD_MISSING");
  const parsed = expenseShape.safeParse(body);
  if (!parsed.success) throw new DomainError("VALIDATION_FAILED");
  return {
    ...parsed.data,
    foreignAmountCents: has(body, "foreignAmount") && parsed.data.method !== "twd" ? foreignCents(body.foreignAmount) : null,
    twdAmount: has(body, "twdAmount") && parsed.data.method !== "cash" ? twdAmount(body.twdAmount) : null,
  };
}

export function parseExchange(body: unknown): ExchangeInput {
  if (!isRecord(body) || !has(body, "exchangedOn") || !has(body, "twdAmount") || !has(body, "foreignAmount")) throw new DomainError("REQUIRED_FIELD_MISSING");
  if (!z.iso.date().safeParse(body.exchangedOn).success) throw new DomainError("VALIDATION_FAILED");
  return { exchangedOn: body.exchangedOn as string, twdAmount: twdAmount(body.twdAmount), foreignAmountCents: foreignCents(body.foreignAmount) };
}

/** 帶 Idempotency-Key 的寫入：寫入與回傳的旅行內容在同一個交易裡。 */
export async function tripWrite(
  request: Request,
  viewer: TripViewer,
  operation: string,
  input: unknown,
  write: (tx: Prisma.TransactionClient) => Promise<string | void>,
  tripIdForView: string | ((result: string) => string),
  status = 201,
) {
  const result = await writeOnce(viewer.ledgerId, request.headers.get("idempotency-key") ?? undefined, operation, input, async (tx) => {
    const written = await write(tx);
    const tripId = typeof tripIdForView === "function" ? tripIdForView(written ?? "") : tripIdForView;
    return { body: await getTripView(viewer, tripId, tx) as unknown as Prisma.InputJsonValue, targetType: "trip", targetId: tripId };
  }, status);
  return idempotentResponse(result);
}

export async function tripResponse(viewer: TripViewer, tripId: string) {
  return Response.json(await getTripView(viewer, tripId, prisma));
}

// 旅行 API 的錯誤原文依 ErrorCode 表；與舊端點共用的代碼在這裡改用旅行的說法。
const tripErrors = { REQUIRED_FIELD_MISSING: { message: "缺少必填欄位" } } as const;

/** 旅行 API 的外殼：同 withLedger，另套用旅行的錯誤原文。 */
export function withTrip<RouteContext = unknown>(handler: Parameters<typeof withLedger<RouteContext>>[0]) {
  return withLedger<RouteContext>(handler, { errors: tripErrors });
}
