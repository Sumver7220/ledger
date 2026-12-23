import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { createShortcutToken, listShortcutTokens, publicOrigin } from "@/features/shortcut/server/shortcut-tokens";

// 設定碼屬於帳號；沿用 withLedger 只是為了共用登入檢查。
export const GET = withLedger(async (_request, { user }) => Response.json({
  installUrl: process.env.SHORTCUT_INSTALL_URL?.trim() || null,
  tokens: await listShortcutTokens(user.id),
}));

export const POST = withLedger(async (request, { user }) => {
  const result = await createShortcutToken(user.id, publicOrigin(request));
  if ("error" in result) return jsonError(422, "SHORTCUT_TOKEN_LIMIT", "已連結的捷徑太多，請先撤銷不用的");
  return Response.json(result, { status: 201 });
});
