import { withLedger } from "@/shared/server/access/with-ledger";
import { getSettingsView } from "@/features/settings/server/settings";

export const GET = withLedger(async (request, context) => {
  return Response.json(await getSettingsView(context.ledger.id));
}, { viewable: true });
