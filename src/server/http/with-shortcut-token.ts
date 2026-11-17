import { authenticateShortcutRequest } from "@/server/shortcut-tokens";

type ShortcutContext = NonNullable<Awaited<ReturnType<typeof authenticateShortcutRequest>>>;

/** 捷徑端點的錯誤：與 ErrorResponse 相同，另在最上層帶 message，捷徑直接拿來顯示通知。 */
export function shortcutError(status: number, code: string, message: string, options: { detail?: string; retryable?: true } = {}) {
  return Response.json(
    { error: { code, message, ...(options.retryable ? { retryable: true } : {}) }, message: options.detail ?? message },
    { status },
  );
}

// 捷徑端點的共同外殼：只接受設定碼（Authorization: Bearer），帳本取自設定碼所屬帳號。
export function withShortcutToken(handler: (request: Request, context: ShortcutContext) => Promise<Response> | Response) {
  return async (request: Request): Promise<Response> => {
    const context = await authenticateShortcutRequest(request);
    if (!context) return shortcutError(401, "SHORTCUT_TOKEN_INVALID", "捷徑設定碼無效或已撤銷", { detail: "捷徑設定碼無效或已撤銷，請到網站的設定頁重新設定捷徑" });
    return handler(request, context);
  };
}
