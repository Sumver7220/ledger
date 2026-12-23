import { z } from "zod";
import { jsonError } from "@/shared/server/access/ledger-context";
import { withLedger } from "@/shared/server/access/with-ledger";
import { revokeShortcutToken } from "@/features/shortcut/server/shortcut-tokens";

type RouteContext = { params: Promise<{ tokenId: string }> };

export const DELETE = withLedger(async (_request, { user }, { params }: RouteContext) => {
  const { tokenId } = await params;
  const revoked = z.uuid().safeParse(tokenId).success && await revokeShortcutToken(user.id, tokenId);
  if (!revoked) return jsonError(404, "SHORTCUT_TOKEN_NOT_FOUND", "捷徑設定碼不存在");
  return new Response(null, { status: 204 });
});
