import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// 不經 Next 直接呼叫 src/app/api 的 route handler。只負責把網址對應到檔案；
// 路由、cookie 與登入在真的伺服器上的行為，由 LEDGER_TEST_HTTP=1 與前端測試守住。

type Handler = (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => Promise<Response> | Response;
type Route = { segments: string[]; file: string };

const API_ROOT = path.resolve(__dirname, "../../../../src/app/api");
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

function findRoutes(directory: string, segments: string[] = []): Route[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return findRoutes(target, [...segments, entry.name]);
    return entry.name === "route.ts" ? [{ segments, file: target }] : [];
  });
}

const isCatchAll = (segment: string) => segment.startsWith("[...");
const isDynamic = (segment: string) => segment.startsWith("[");
/** 和 Next 一樣：同一層先比固定名稱，再比 [id]，最後才是 [...all]。 */
const rank = (route: Route) => route.segments.map((segment) => (isCatchAll(segment) ? "2" : isDynamic(segment) ? "1" : "0")).join("");
const routes = findRoutes(API_ROOT).sort((a, b) => rank(a).localeCompare(rank(b)));

function match(route: Route, parts: string[]): Record<string, string | string[]> | null {
  const params: Record<string, string | string[]> = {};
  for (const [index, segment] of route.segments.entries()) {
    if (isCatchAll(segment)) {
      if (index >= parts.length) return null;
      params[segment.slice(4, -1)] = parts.slice(index);
      return params;
    }
    const part = parts[index];
    if (part === undefined) return null;
    if (isDynamic(segment)) params[segment.slice(1, -1)] = part;
    else if (segment !== part) return null;
  }
  return route.segments.length === parts.length ? params : null;
}

/** 以網址與方法呼叫對應的 route handler；對不到路由回 404，沒有這個方法回 405，沒接住的例外回 500。 */
export async function callApp(url: URL, init: RequestInit): Promise<Response> {
  const parts = url.pathname.split("/").filter(Boolean).slice(1).map(decodeURIComponent);
  for (const route of routes) {
    const params = match(route, parts);
    if (!params) continue;
    const handlers = (await import(pathToFileURL(route.file).href)) as Record<string, Handler | undefined>;
    const method = (init.method ?? "GET").toUpperCase();
    const handler = METHODS.includes(method) ? handlers[method] : undefined;
    if (!handler) return new Response(null, { status: 405 });
    try {
      return await handler(new Request(url, init), { params: Promise.resolve(params) });
    } catch (error) {
      console.error(`${method} ${url.pathname} 發生未處理的錯誤`, error);
      return new Response("Internal Server Error", { status: 500 });
    }
  }
  return new Response(null, { status: 404 });
}
