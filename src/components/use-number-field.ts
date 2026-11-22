import { checkAmount, checkWholeNumber, type AmountCheck } from "@/lib/amount-input";

// 金額／整數欄位的規則，搭配 form-number-field 的 ruleValidator、ruleValue 與 numberFieldProps 使用。
type Rule = (raw: unknown) => AmountCheck;
export const amountRule = (min: 0 | 1 = 1): Rule => (raw) => checkAmount(raw, { min });
export const wholeNumberRule = (min: number, max: number, label: string): Rule => (raw) => checkWholeNumber(raw, { min, max, label });
