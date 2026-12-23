import { PAYMENT_METHODS, type PaymentMethodValue } from "../domain/display-order";

const LABELS: Record<PaymentMethodValue, string> = { cash: "現金", credit_card: "信用卡", line_pay: "LINE Pay", bank_transfer: "銀行轉帳", other: "其他" };

export const paymentMethods = PAYMENT_METHODS.map((value) => ({ value, label: LABELS[value] }));

/** 依帳本排的順序列出付款方式；還沒載入設定時用預設順序。 */
export const paymentMethodOptions = (order: readonly string[] | undefined) =>
  order?.length ? order.flatMap((value) => paymentMethods.filter((item) => item.value === value)) : paymentMethods;

/** 兩個欄位常被搞混，表單上用同一組說明。 */
export const paymentSourceHint = "哪張卡或哪個帳戶";
export const paymentMethodHint = "怎麼付：現金、刷卡、轉帳…";

export const paymentMethodLabel = (value: string | null | undefined) =>
  paymentMethods.find((item) => item.value === value)?.label ?? "未指定";

// 付款來源的類型決定預設付款方式；記帳面板與固定／分期表單共用，避免信用卡扣款被存成現金（F01、R01）。
export function suggestedPaymentMethod(sourceType: string | null | undefined) {
  if (sourceType === "credit_card") return "credit_card";
  if (sourceType === "bank_account") return "bank_transfer";
  if (sourceType === "cash" || !sourceType) return "cash";
  return "other";
}
