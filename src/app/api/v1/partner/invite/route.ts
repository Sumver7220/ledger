import { withLedger } from "@/shared/server/access/with-ledger";
import { createPartnerInvite, revokePartnerInvite } from "@/features/partners/server/partners";

export const POST = withLedger(async (_request, { user }) => Response.json(await createPartnerInvite(user.id), { status: 201 }));

export const DELETE = withLedger(async (_request, { user }) => Response.json(await revokePartnerInvite(user.id)));
