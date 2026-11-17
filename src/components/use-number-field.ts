"use client";

import { useId, useState, type FocusEvent } from "react";
import { checkAmount, checkWholeNumber, type AmountCheck } from "@/lib/amount-input";

type Rule = (raw: unknown) => AmountCheck;
export const amountRule = (min: 0 | 1 = 1): Rule => (raw) => checkAmount(raw, { min });
export const wholeNumberRule = (min: number, max: number, label: string): Rule => (raw) => checkWholeNumber(raw, { min, max, label });

/**
 * 受控的金額／整數欄位：保留使用者輸入的原文，送出前以 rule 驗證。
 * 搭配 AmountInput 使用（`<AmountInput {...field.props} />`）；validate() 失敗時顯示錯誤並聚焦該欄位，回傳 null。
 * 多個欄位用 validateAll 一起驗證。
 */
export function useNumberField(initial: number | string, rule: Rule) {
  const id = useId();
  const [value, setValue] = useState<number | string>(initial);
  const [error, setError] = useState("");

  const focus = () => document.getElementById(id)?.focus();
  /** 驗證目前原文。focus 為 false 時只顯示錯誤，供多欄位表單自行聚焦第一個錯誤欄位。 */
  function validate(shouldFocus = true): number | null {
    const check = rule(value);
    if (check.ok) { setError(""); return check.value; }
    setError(check.message);
    if (shouldFocus) focus();
    return null;
  }

  return {
    value,
    /** 換成另一個初始值（例如開啟另一筆的修改表單），並清除錯誤。 */
    reset(next: number | string) { setValue(next); setError(""); },
    validate,
    focus,
    props: {
      id,
      value,
      withAsterisk: true,
      error: error || undefined,
      onChange: (next: number | string) => {
        setValue(next);
        if (error) { const check = rule(next); setError(check.ok ? "" : check.message); }
      },
      // 失焦只檢查已填的值，不改動欄位內容。
      onBlur: (event: FocusEvent<HTMLInputElement>) => {
        const text = event.currentTarget.value;
        if (text.trim()) { const check = rule(text); setError(check.ok ? "" : check.message); }
      },
    },
  };
}

type NumberField = ReturnType<typeof useNumberField>;
/** 依畫面順序驗證多個欄位：全部顯示錯誤，只聚焦第一個錯誤欄位。全部合法時回傳各欄位的值，否則 null。 */
export function validateAll(fields: NumberField[]): number[] | null {
  const values = fields.map((field) => field.validate(false));
  const firstInvalid = values.findIndex((value) => value === null);
  if (firstInvalid >= 0) { fields[firstInvalid]!.focus(); return null; }
  return values as number[];
}
