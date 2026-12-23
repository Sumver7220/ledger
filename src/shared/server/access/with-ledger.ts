import { DomainError, type ErrorCode } from "@/shared/domain/errors";
import { ensureLedgerForUser, getLedgerForRequest } from "./ledger-context";
import { jsonError } from "@/shared/server/http/json-error";
import { findPartnerUserId } from "./partner-lookup";
import { errorResponse, type ErrorOverride } from "@/shared/server/http/error-response";

type LedgerContext = NonNullable<Awaited<ReturnType<typeof getLedgerForRequest>>> & {
  /** true 表示 ledger 是互相查看對象的帳本（唯讀）。 */
  viewingPartner: boolean;
};
type Options = {
  errors?: Partial<Record<ErrorCode, ErrorOverride>>;
  /** 讀取操作可帶 `ledgerId` 查看互相查看對象的帳本。只能用在不改資料的 GET。 */
  viewable?: boolean;
};

const accessDenied = () => jsonError(403, "ACCESS_DENIED", "無權存取此資料");

/**
 * 依 `ledgerId` 查詢參數決定這次請求用哪本帳本：
 * 省略或是自己的帳本時用自己的；可查看的讀取操作可指定互相查看對象的帳本；
 * 寫入操作只要帶了 `ledgerId` 一律拒絕，避免誤以為能改對方的帳本。
 */
async function resolveLedger(request: Request, own: NonNullable<Awaited<ReturnType<typeof getLedgerForRequest>>>, viewable: boolean) {
  const requested = new URL(request.url).searchParams.get("ledgerId");
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (requested === null) return { context: { ...own, viewingPartner: false } };
  if (!isRead) return { response: jsonError(403, "READ_ONLY_LEDGER", "對方的帳本只能查看") };
  if (requested === own.ledger.id) return { context: { ...own, viewingPartner: false } };
  if (!viewable) return { response: accessDenied() };
  const partnerId = await findPartnerUserId(own.user.id);
  if (!partnerId) return { response: accessDenied() };
  const partnerLedger = await ensureLedgerForUser(partnerId);
  if (partnerLedger.id !== requested) return { response: accessDenied() };
  return { context: { ...own, ledger: partnerLedger, viewingPartner: true } };
}

// 帳本 API 的共同外殼：確認登入、取得帳本，並把 DomainError 轉成合約定義的錯誤回應。
export function withLedger<RouteContext = unknown>(
  handler: (request: Request, ledgerContext: LedgerContext, routeContext: RouteContext) => Promise<Response> | Response,
  options: Options = {},
) {
  return async (request: Request, routeContext: RouteContext): Promise<Response> => {
    const own = await getLedgerForRequest(request);
    if (!own) return jsonError(401, "UNAUTHENTICATED", "請先登入");
    const resolved = await resolveLedger(request, own, options.viewable ?? false);
    if (resolved.response) return resolved.response;
    try {
      return await handler(request, resolved.context, routeContext);
    } catch (error) {
      if (error instanceof DomainError) return errorResponse(error, options.errors?.[error.code]);
      throw error;
    }
  };
}
