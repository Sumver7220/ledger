import { withLedger } from "@/server/http/with-ledger";
import { getSettingsView } from "@/server/services/settings";

export const GET = withLedger(async (request, context) => {
  return Response.json(await getSettingsView(context.ledger.id));
}, { viewable: true });
