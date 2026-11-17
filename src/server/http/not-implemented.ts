// 尚未實作的 /api/v1 端點一律回 501；各端點在對應 Feature phase 的 GREEN 實作。
export function notImplemented(): Response {
  return new Response(null, { status: 501 });
}
