// 使用者自訂的顯示順序：分類、付款來源與付款方式。

export const PAYMENT_METHODS = ["cash", "credit_card", "line_pay", "bank_transfer", "other"] as const;
export type PaymentMethodValue = (typeof PAYMENT_METHODS)[number];

export const ORDER_LISTS = ["expense_categories", "income_categories", "payment_sources", "payment_methods"] as const;
export type OrderList = (typeof ORDER_LISTS)[number];

/** 帳本記下的付款方式順序；沒記過或缺了某些方式時，缺的依預設順序接在後面。 */
export function orderedPaymentMethods(saved: readonly string[]): PaymentMethodValue[] {
  const known = saved.filter((value, index): value is PaymentMethodValue =>
    (PAYMENT_METHODS as readonly string[]).includes(value) && saved.indexOf(value) === index);
  return [...known, ...PAYMENT_METHODS.filter((value) => !known.includes(value))];
}

/** 送來的排序要剛好是目前清單上的每一項各一次；畫面過期（有人新增或封存）時不接受，避免漏排。 */
export function isCompleteOrder(current: readonly string[], requested: readonly string[]) {
  return requested.length === current.length
    && new Set(requested).size === requested.length
    && requested.every((id) => current.includes(id));
}

/** 新增的項目排在同一層的最後面。 */
export function nextSortOrder(existing: readonly number[]) {
  return existing.length ? Math.max(...existing) + 1 : 0;
}
