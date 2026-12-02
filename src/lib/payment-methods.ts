export const paymentMethods = [
  { value: "cash", label: "現金" },
  { value: "credit_card", label: "信用卡" },
  { value: "line_pay", label: "LINE Pay" },
  { value: "bank_transfer", label: "銀行轉帳" },
  { value: "other", label: "其他" },
];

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
