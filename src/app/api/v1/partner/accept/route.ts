import { withLedger } from "@/shared/server/access/with-ledger";
import { acceptPartnerInvite } from "@/features/partners/server/partners";

export const POST = withLedger(async (request, { user }) => {
  const body = await request.json().catch(() => null) as { code?: unknown } | null;
  return Response.json(await acceptPartnerInvite(user.id, body?.code));
});
