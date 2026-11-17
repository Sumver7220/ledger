import type { Schemas } from "@/contracts";

type Debt = Schemas["DebtBoardItem"];

export const counterpartyLabel = ({ name, sameNameIndex }: { name: string; sameNameIndex?: number }) =>
  (sameNameIndex ?? 1) > 1 ? `${name}（第 ${sameNameIndex} 位）` : name;

export function debtKindLabel(debt: Pick<Debt, "direction" | "managedBy">) {
  if (debt.managedBy === "split_payment") return "代墊待收";
  if (debt.managedBy === "paid_by_other") return "代付待還";
  if (debt.managedBy === "refund_overpaid") return "退款待退還";
  return debt.direction === "lent" ? "借給別人" : "向別人借";
}

// 別人欠我的是「收回」，我欠別人的是「歸還」。
export const settleVerb = (side: Debt["side"]) => (side === "receivable" ? "收回" : "歸還");

export function debtStatusLabel(debt: Pick<Debt, "remainingAmount" | "overdue" | "dueOn">, today: string) {
  if (debt.remainingAmount === 0) return "已結清";
  if (debt.overdue && debt.dueOn) {
    // 伺服器判定逾期，天數用裝置的日期算；裝置時間不準時就不寫天數，避免出現負數。
    const days = Math.round((Date.parse(today) - Date.parse(debt.dueOn)) / 86_400_000);
    return days > 0 ? `已逾期 ${days} 天` : "已逾期";
  }
  return "未結清";
}
