import { withLedger } from "@/shared/server/access/with-ledger";
import { listCounterparties } from "@/features/debts/server/counterparties";

export const GET = withLedger(async (request, context) => {
  return Response.json({ items: await listCounterparties(context.ledger.id) });
});
