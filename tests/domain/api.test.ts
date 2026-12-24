import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, CONNECTION_FAILED_MESSAGE, failureText, setSignedOutHandler, setViewingLedger, type ApiFailure } from "../../src/shared/ui/api";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();
const sent = () => { const [url, init] = fetchMock.mock.calls.at(-1)!; return { url, init: init! }; };

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); setViewingLedger(null); setSignedOutHandler(() => {}); });
afterEach(() => vi.unstubAllGlobals());

describe("api", () => {
  it("讀取時不用快取，成功回傳內容", async () => {
    fetchMock.mockResolvedValue(json({ a: 1 }));
    expect(await api("/api/v1/settings")).toEqual({ ok: true, status: 200, data: { a: 1 } });
    expect(sent().init).toMatchObject({ method: "GET", cache: "no-store" });
  });

  it("寫入時帶版本、重送識別與 JSON 內容", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    expect(await api("/api/v1/debts/1", { method: "PATCH", body: { a: 1 }, version: 3, idempotencyKey: "k" })).toEqual({ ok: true, status: 204, data: null });
    expect(sent().init).toMatchObject({ body: '{"a":1}', headers: { "content-type": "application/json", "if-match": "3", "idempotency-key": "k" } });
  });

  it("已經轉好的 JSON 照原樣送，檔案不寫內容類型", async () => {
    fetchMock.mockImplementation(async () => json({}));
    await api("/api/v1/debts", { method: "POST", body: '{"b":2}' });
    expect(sent().init.body).toBe('{"b":2}');
    const form = new FormData();
    await api("/api/v1/data-imports", { method: "POST", body: form });
    expect(sent().init).toMatchObject({ body: form, headers: {} });
  });

  it("查看對方帳本時帶上帳本識別，互相查看的端點除外", async () => {
    fetchMock.mockImplementation(async () => json({}));
    setViewingLedger("L");
    await api("/api/v1/settings");
    expect(sent().url).toBe("/api/v1/settings?ledgerId=L");
    await api("/api/v1/plans?month=2026-11");
    expect(sent().url).toBe("/api/v1/plans?month=2026-11&ledgerId=L");
    await api("/api/v1/partner");
    expect(sent().url).toBe("/api/v1/partner");
  });

  it("登入過期時通知版面", async () => {
    const handler = vi.fn();
    setSignedOutHandler(handler);
    fetchMock.mockResolvedValue(json({ error: { code: "UNAUTHENTICATED", message: "請先登入" } }, 401));
    expect(await api("/api/v1/settings")).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED", message: "請先登入" });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("斷線、逾時與取消都不丟例外，並分得出逾時", async () => {
    fetchMock.mockRejectedValue(new TypeError("斷線"));
    expect(await api("/api/v1/settings")).toMatchObject({ ok: false, status: 0, timedOut: false });
    fetchMock.mockImplementation((_, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(new Error("中止")))));
    expect(await api("/api/v1/settings", { timeoutMs: 5 })).toMatchObject({ ok: false, status: 0, timedOut: true });
    const controller = new AbortController();
    const pending = api("/api/v1/settings", { signal: controller.signal, timeoutMs: 5000 });
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, status: 0, timedOut: false });
  });

  it("失敗文字：伺服器說明優先，其次是操作說明，沒收到回應時說明連線失敗", () => {
    const failure: ApiFailure = { ok: false, status: 422, code: null, message: "伺服器說明", timedOut: false };
    expect(failureText(failure, "操作說明")).toBe("伺服器說明");
    expect(failureText({ ...failure, message: null }, "操作說明")).toBe("操作說明");
    expect(failureText({ ...failure, status: 0 }, "操作說明")).toBe(CONNECTION_FAILED_MESSAGE);
  });
});
