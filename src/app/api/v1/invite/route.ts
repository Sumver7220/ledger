import { withLedger } from "@/server/http/with-ledger";
import { createInvite, getCurrentInvite, revokeInvite } from "@/server/auth/invites";

// 邀請屬於帳號；沿用 withLedger 只是為了共用登入檢查。
export const GET = withLedger(async (_request, { user }) => Response.json(await getCurrentInvite(user.id)));

export const POST = withLedger(async (_request, { user }) => Response.json(await createInvite(user.id), { status: 201 }));

export const DELETE = withLedger(async (_request, { user }) => Response.json(await revokeInvite(user.id)));
