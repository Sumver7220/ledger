import { expect, type Page, type Response } from "@playwright/test";
import type { ApiPayload } from "../../shared/http";

export interface ObservedApiResponse {
  method: string;
  url: string;
  status: number;
  body: ApiPayload;
}

interface Tracker {
  inFlight: number;
  /** 這次打開的頁面是否已經送出過 /api/v1 請求；重新載入或開新頁面時歸零。 */
  requestedSinceOpen: boolean;
  last?: ObservedApiResponse;
  responses: ObservedApiResponse[];
  requestCount: number;
  requests: ObservedApiRequest[];
}

export interface ObservedApiRequest {
  method: string;
  url: string;
}

const trackers = new WeakMap<Page, Tracker>();

function isApi(url: string): boolean {
  return new URL(url).pathname.startsWith("/api/v1/");
}

// 追蹤頁面發出的 /api/v1 請求：進行中的數量、送出總數與最後一個回應（供 world.lastApiResponse）。
export function trackApi(page: Page): void {
  if (trackers.has(page)) return;
  const tracker: Tracker = { inFlight: 0, requestedSinceOpen: false, responses: [], requestCount: 0, requests: [] };
  trackers.set(page, tracker);
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) tracker.requestedSinceOpen = false;
    if (!isApi(request.url())) return;
    tracker.requestedSinceOpen = true;
    tracker.inFlight++;
    tracker.requestCount++;
    tracker.requests.push({ method: request.method(), url: request.url() });
  });
  const done = (url: string) => {
    if (isApi(url)) tracker.inFlight = Math.max(0, tracker.inFlight - 1);
  };
  page.on("requestfailed", (request) => done(request.url()));
  page.on("response", async (response: Response) => {
    if (!isApi(response.url())) return;
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    tracker.last = { method: response.request().method(), url: response.url(), status: response.status(), body };
    tracker.responses.push(tracker.last);
    done(response.url());
  });
}

export function lastApiResponse(page: Page): ObservedApiResponse | undefined {
  return trackers.get(page)?.last;
}

export function apiResponses(page: Page): ObservedApiResponse[] {
  return trackers.get(page)?.responses ?? [];
}

/**
 * 頁面建立以來「送出」的 /api/v1 請求（在 request 事件記錄，不論之後完成、失敗或被中止）。
 * 判斷「沒有送出某請求」要用這個，不能只看 apiResponses：已送出但中止或尚未回來的請求不會出現在回應裡。
 */
export function apiRequests(page: Page): ObservedApiRequest[] {
  const tracker = trackers.get(page);
  if (!tracker) throw new Error("此頁面沒有追蹤 API 請求，無法判斷是否送出請求");
  return tracker.requests;
}

/** 頁面到目前為止送出的 /api/v1 請求數；「無法點選」時用來確認點擊沒有送出請求。 */
export function apiRequestCount(page: Page): number {
  return trackers.get(page)?.requestCount ?? 0;
}

// 等待條件（前端 dsl.md 共通約定）：相關 /api/v1 回應完成，且畫面不再顯示「儲存中…」或骨架列。
// 骨架列與載入中區塊以 aria-busy="true" 標示。
export async function settle(page: Page, timeout = 15_000): Promise<void> {
  const tracker = trackers.get(page);
  const deadline = Date.now() + timeout;
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    if ((tracker?.inFlight ?? 0) > 0) quietSince = Date.now();
    // 剛打開的頁面可能還沒開始要資料（電腦忙時超過 150ms），等久一點才算沒有請求。
    else if (Date.now() - quietSince >= (tracker && !tracker.requestedSinceOpen ? 1000 : 150)) break;
    await page.waitForTimeout(50);
  }
  await expect(page.getByText("儲存中…")).toHaveCount(0, { timeout: Math.max(0, deadline - Date.now()) });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: Math.max(0, deadline - Date.now()) });
}
