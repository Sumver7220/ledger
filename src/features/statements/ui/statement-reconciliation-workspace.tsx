"use client";

import { BatchView } from "./batch-view";
import { ImportHome } from "./import-home";

export function StatementReconciliationWorkspace({ batchId }: { batchId?: string }) {
  return batchId ? <BatchView batchId={batchId} /> : <ImportHome />;
}
