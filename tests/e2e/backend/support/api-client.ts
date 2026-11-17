import { apiRequestAt, testEndpointAt, type ApiPayload, type ApiResponse, type RequestOptions, type TestEndpoint } from "../../shared/http";
import { baseUrl } from "./server";

export type { ApiPayload, ApiResponse, RequestOptions };

/** 對後端測試伺服器呼叫 /api/v1。 */
export function apiRequest<T = ApiPayload>(method: string, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
  return apiRequestAt<T>(baseUrl, method, path, options);
}

/** 對後端測試伺服器呼叫 /api/test/**。 */
export function testEndpoint(method: string, name: TestEndpoint, body?: unknown): Promise<Response> {
  return testEndpointAt(baseUrl, method, name, { body });
}


