import { apiRequestAt, testEndpointAt, type ApiPayload, type ApiResponse, type RequestOptions, type TestEndpoint } from "../../shared/http";
import { assertContract } from "./contract";
import { baseUrl } from "./server";

export type { ApiPayload, ApiResponse, RequestOptions };

/** 呼叫 /api/v1，並確認請求與回應都符合合約。 */
export async function apiRequest<T = ApiPayload>(method: string, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
  const response = await apiRequestAt<T>(baseUrl, method, path, options);
  const url = new URL(path, "http://contract.local");
  assertContract(method, url.pathname, { ...options, query: { ...Object.fromEntries(url.searchParams), ...options.query } }, response);
  return response;
}

/** 呼叫只在測試模式存在的 /api/test/**。 */
export function testEndpoint(method: string, name: TestEndpoint, body?: unknown): Promise<Response> {
  return testEndpointAt(baseUrl, method, name, { body });
}
