import { createHash } from "node:crypto";
import { z } from "zod";

const cursorSchema = z.object({
  version: z.literal(1), scope: z.string().length(64),
  date: z.iso.date(), createdAt: z.iso.datetime({ precision: 6 }),
  id: z.uuid(), kind: z.enum(["transaction", "refund", "debt"]),
}).strict();
export type RecordBoundary = Omit<z.infer<typeof cursorSchema>, "version" | "scope">;

export function recordScope(ledgerId: string, params: URLSearchParams) {
  const filters = [...params.entries()].filter(([key]) => key !== "cursor" && key !== "limit")
    .map(([key, value]) => [key, key === "q" ? value.trim() : value]).sort(([a], [b]) => a!.localeCompare(b!));
  return createHash("sha256").update(JSON.stringify([ledgerId, filters])).digest("hex");
}

export function readRecordsPagination(ledgerId: string, params: URLSearchParams) {
  const rawLimit = params.get("limit") ?? "50";
  if (!/^[1-9]\d*$/.test(rawLimit) || Number(rawLimit) > 100) return null;
  const scope = recordScope(ledgerId, params);
  const rawCursor = params.get("cursor");
  if (!rawCursor) return { limit: Number(rawLimit), scope, cursor: null };
  if (rawCursor.length > 1024 || !/^[\w-]+$/.test(rawCursor)) return null;
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(rawCursor, "base64url").toString()));
    if (!parsed.success || parsed.data.scope !== scope) return null;
    return { limit: Number(rawLimit), scope, cursor: parsed.data };
  } catch { return null; }
}

export function encodeRecordCursor(boundary: RecordBoundary, scope: string) {
  return Buffer.from(JSON.stringify({ version: 1, scope, ...boundary })).toString("base64url");
}

export function compareRecordBoundaries(a: RecordBoundary, b: RecordBoundary) {
  const compare = (left: string, right: string) => left === right ? 0 : left < right ? 1 : -1;
  return compare(a.date, b.date) || compare(a.createdAt, b.createdAt) || compare(a.id, b.id) || compare(a.kind, b.kind);
}

