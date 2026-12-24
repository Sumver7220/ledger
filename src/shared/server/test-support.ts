import { isTestMode } from "@/shared/server/db/database-url";

// /api/test/** 只在測試模式存在；正式環境一律 404。
export function testOnly(handler: (request: Request) => Promise<Response> | Response) {
  return async (request: Request): Promise<Response> => {
    if (!isTestMode()) return new Response(null, { status: 404 });
    return handler(request);
  };
}
