import { randomUUID } from "node:crypto";
import { send } from "./transport";

// API payload fields vary by endpoint; keep the test transport generic.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ApiPayload = any;

export interface ApiResponse<T = ApiPayload> {
  status: number;
  headers: Headers;
  body: T;
}

export interface RequestOptions {
  /** 使用者的 session cookie（`better-auth.session_token=...`）。 */
  cookie?: string;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** 建立類請求（POST）預設自動產生；傳字串指定來源事件識別，傳 false 不帶。 */
  idempotencyKey?: string | false;
  /** 修改既有聚合時帶目前版本（或句中指定的舊版本）；不傳就不帶 If-Match。 */
  ifMatch?: number | string;
  /** 送原始內容（例如 multipart 上傳）時使用，會略過 JSON 序列化。 */
  rawBody?: BodyInit;
  headers?: Record<string, string>;
}

// 呼叫 /api/v1 的薄封裝：只處理 session、冪等鍵與版本標頭，不帶任何 DSL 語意。
export async function apiRequestAt<T = ApiPayload>(
  baseUrl: string,
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<ApiResponse<T>> {
  const url = new URL(`/api/v1${path}`, baseUrl);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const headers: Record<string, string> = { ...options.headers };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined && options.rawBody === undefined) headers["content-type"] = "application/json";
  if (method === "POST" && options.idempotencyKey !== false) {
    headers["idempotency-key"] = options.idempotencyKey ?? randomUUID();
  }
  if (options.ifMatch !== undefined) headers["if-match"] = `"${String(options.ifMatch).replace(/"/g, "")}"`;

  const response = await send(url, {
    method,
    headers,
    body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  const text = await response.text();
  let body: unknown = text || undefined;
  if (text && response.headers.get("content-type")?.includes("json")) body = JSON.parse(text);
  return { status: response.status, headers: response.headers, body: body as T };
}

export type TestEndpoint = "clock" | "fault" | "snapshot";

// 呼叫只在測試模式存在的 /api/test/** 端點。
export async function testEndpointAt(
  baseUrl: string,
  method: string,
  name: TestEndpoint,
  options: { body?: unknown; cookie?: string; query?: Record<string, string> } = {},
): Promise<Response> {
  const url = new URL(`/api/test/${name}`, baseUrl);
  for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, value);
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  return send(url, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}


