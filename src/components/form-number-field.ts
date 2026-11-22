"use client";

import type { FocusEvent } from "react";
import type { UseFormReturnType } from "@mantine/form";
import type { AmountCheck } from "@/lib/amount-input";

type Rule = (raw: unknown) => AmountCheck;

/** 把 amountRule／wholeNumberRule／checkOptionalAmount 轉成 useForm 的 validate 規則：合法回 null，否則回錯誤訊息。 */
export const ruleValidator = (rule: (raw: unknown) => { ok: true } | { ok: false; message: string }) => (value: unknown) => {
  const check = rule(value);
  return check.ok ? null : check.message;
};

/** 送出時取出已通過驗證的數值（form.onSubmit 只在全部合法時呼叫，所以這裡一定是合法值）。 */
export function ruleValue(rule: Rule, raw: unknown): number {
  const check = rule(raw);
  if (!check.ok) throw new Error(check.message);
  return check.value;
}

/**
 * useForm 上的金額／整數欄位（搭配 AmountInput）：沿用原本 useNumberField 的規則（F01）。
 * - 失焦只檢查已填的值，空白欄位離開時不跳錯誤，按送出才提醒。
 * - 欄位已有錯誤時，每次修改都重新檢查，改對才消失（不是一改就清掉）。
 * 欄位的值保持使用者輸入的原文，送出時再以 ruleValue 轉成數字。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 各表單的 values 型別不同，這裡只用路徑字串操作。
export function numberFieldProps(form: UseFormReturnType<any>, path: string) {
  const props = form.getInputProps(path);
  const hasError = Boolean(form.errors[path]);
  return {
    ...props,
    withAsterisk: true,
    onChange: (next: number | string) => {
      props.onChange(next);
      if (hasError) form.validateField(path);
    },
    onBlur: (event: FocusEvent<HTMLInputElement>) => {
      props.onBlur?.(event);
      if (event.currentTarget.value.trim()) form.validateField(path);
    },
  };
}
