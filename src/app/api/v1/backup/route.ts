import { withLedger } from "@/shared/server/access/with-ledger";
import { exportBackup } from "@/features/data-transfer/server/export-backup";

export const GET = withLedger(async (request, context) => {
  return Response.json(await exportBackup(context.ledger.id), {
    headers: { "content-disposition": `attachment; filename="personal-ledger-backup-${new Date().toISOString().slice(0, 10)}.json"` },
  });
});
