import { describe, expect, it } from "vitest";
import { compareRecordBoundaries, encodeRecordCursor, readRecordsPagination, recordScope, type RecordBoundary } from "../../src/features/reports/server/records-pagination";

const row: RecordBoundary = { id: "00000000-0000-4000-8000-000000000001", date: "2026-11-08", createdAt: "2026-11-08T10:00:00.123456Z", kind: "transaction" };
describe("records cursor boundaries", () => {
  it("limits page size and rejects malformed cursors", () => {
    expect(readRecordsPagination("a", new URLSearchParams())?.limit).toBe(50);
    expect(readRecordsPagination("a", new URLSearchParams("limit=100"))?.limit).toBe(100);
    for (const query of ["limit=0", "limit=-1", "limit=101", "limit=1.5", "limit=Infinity", "cursor=broken"]) expect(readRecordsPagination("a", new URLSearchParams(query))).toBeNull();
  });
  it("binds continuation to the owner and full filter, independent of parameter order", () => {
    const params = new URLSearchParams("month=2026-11&q=coffee");
    const scope = recordScope("a", params);
    const cursor = encodeRecordCursor(row, scope);
    expect(readRecordsPagination("a", new URLSearchParams({ q: "coffee", month: "2026-11", cursor }))?.cursor?.id).toBe(row.id);
    expect(readRecordsPagination("b", new URLSearchParams({ q: "coffee", month: "2026-11", cursor }))).toBeNull();
    expect(readRecordsPagination("a", new URLSearchParams({ q: "tea", month: "2026-11", cursor }))).toBeNull();
  });
  it("uses a deterministic tie breaker even when different tables share an id and creation time", () => {
    const values: RecordBoundary[] = [{ ...row, kind: "debt" }, row, { ...row, kind: "refund" }, { ...row, id: "00000000-0000-4000-8000-000000000002" }, { ...row, date: "2026-11-09" }];
    expect(values.sort(compareRecordBoundaries).map((item) => [item.date, item.id.slice(-1), item.kind])).toEqual([
      ["2026-11-09", "1", "transaction"], ["2026-11-08", "2", "transaction"], ["2026-11-08", "1", "transaction"], ["2026-11-08", "1", "refund"], ["2026-11-08", "1", "debt"],
    ]);
  });
  it("preserves microseconds instead of truncating a timestamp to JS Date precision", () => {
    const params = new URLSearchParams();
    params.set("cursor", encodeRecordCursor(row, recordScope("a", params)));
    expect(readRecordsPagination("a", params)?.cursor?.createdAt).toBe("2026-11-08T10:00:00.123456Z");
    expect([{ ...row, createdAt: "2026-11-08T10:00:00.123455Z" }, row].sort(compareRecordBoundaries)[0]).toEqual(row);
  });
});
