import type { Schemas } from "@/contracts";
import { shortDate } from "@/shared/ui/format";

export type Category = Schemas["Category"];
export type PaymentSource = Schemas["PaymentSource"];
export type StatementMapping = Schemas["ColumnMapping"];
export type StatementRow = Schemas["StatementRow"];
export type StatementBatch = Schemas["StatementImport"];
export type BatchSummary = Schemas["StatementImportSummary"];

export const STATUS_LABELS: Record<string, string> = {
  pending: "待處理", suspected_match: "疑似相符", linked: "已連結", backfilled: "已補記",
  ignored: "已忽略", refund_pending: "退款待處理", refund_resolved: "已轉退款",
  unprocessable: "無法處理", duplicate: "先前已匯入",
};
export const FIELD_LABELS: Array<[keyof StatementMapping, string]> = [["date", "日期"], ["amount", "金額"], ["description", "摘要"]];
export const needsAction = (status: string) => ["suspected_match", "pending", "refund_pending"].includes(status);
export const rangeLabel = (from: string | null | undefined, to: string | null | undefined) => (from && to ? `${shortDate(from)}至 ${shortDate(to)}` : "無有效日期");
