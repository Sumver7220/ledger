import { DomainError, type ErrorCode } from "@/domain/errors";
import { getLedgerForRequest, jsonError } from "@/server/ledger-context";
import { errorResponse, type ErrorOverride } from "./error-response";

type LedgerContext = NonNullable<Awaited<ReturnType<typeof getLedgerForRequest>>>;
type Options = { errors?: Partial<Record<ErrorCode, ErrorOverride>> };

// 帳本 API 的共同外殼：確認登入、取得帳本，並把 DomainError 轉成合約定義的錯誤回應。
export function withLedger<RouteContext = unknown>(
  handler: (request: Request, ledgerContext: LedgerContext, routeContext: RouteContext) => Promise<Response> | Response,
  options: Options = {},
) {
  return async (request: Request, routeContext: RouteContext): Promise<Response> => {
    const ledgerContext = await getLedgerForRequest(request);
    if (!ledgerContext) return jsonError(401, "UNAUTHENTICATED", "請先登入");
    try {
      return await handler(request, ledgerContext, routeContext);
    } catch (error) {
      if (error instanceof DomainError) return errorResponse(error, options.errors?.[error.code]);
      throw error;
    }
  };
}
