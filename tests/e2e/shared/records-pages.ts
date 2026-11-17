import assert from "node:assert/strict";

// 依同一組條件從第一頁讀到最後一頁，回傳所有 items。
// 用於「完整條件」的權威重算：API 的 count／counts／totals 按完整條件計算，不能只拿目前頁的 items 比對。
// 傳入的條件若帶 cursor 會先移除，一律從第一頁開始讀。
export type RecordsPageResponse = { status: number; body: unknown };

export async function readAllRecordPages(
  query: URLSearchParams,
  fetchPage: (params: URLSearchParams) => Promise<RecordsPageResponse>,
  maxPages = 50,
): Promise<Record<string, unknown>[]> {
  const params = new URLSearchParams(query);
  params.delete("cursor");
  const items: Record<string, unknown>[] = [];
  let response = await fetchPage(params);
  for (let page = 1; ; page++) {
    assert.equal(response.status, 200, `第 ${page} 頁查詢應成功：${JSON.stringify(response.body)}`);
    const body = response.body as { items?: unknown; nextCursor?: unknown };
    assert.ok(Array.isArray(body.items), `第 ${page} 頁缺少 items 清單`);
    items.push(...(body.items as Record<string, unknown>[]));
    if (body.nextCursor === null || body.nextCursor === undefined) return items;
    assert.equal(typeof body.nextCursor, "string", `第 ${page} 頁的 nextCursor 應為字串或 null`);
    assert.ok(page < maxPages, `讀到第 ${maxPages} 頁仍未結束，可能是游標沒有前進`);
    const next = new URLSearchParams(params);
    next.set("cursor", body.nextCursor as string);
    response = await fetchPage(next);
  }
}
