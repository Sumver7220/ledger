import { shortcutError, withShortcutToken } from "@/features/shortcut/server/with-shortcut-token";
import { recordShortcutEntry } from "@/features/shortcut/server/shortcut-entries";

// 捷徑記下一筆支出；只接受設定碼。回應與錯誤都帶 message，捷徑直接拿來顯示通知。
export const POST = withShortcutToken(async (request, { ledger }) => {
  const body: unknown = await request.json().catch(() => null);
  const result = await recordShortcutEntry(ledger, body, request.headers.get("idempotency-key") ?? undefined);
  if ("error" in result) {
    const { status, code, message, detail, retryable } = result.error;
    return shortcutError(status, code, message, { detail, retryable });
  }
  if ("replay" in result) return Response.json(result.replay.body, { status: result.replay.status, headers: { "Idempotent-Replayed": "true" } });
  return Response.json(result.created, { status: 201 });
});
