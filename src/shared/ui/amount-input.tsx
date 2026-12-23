"use client";

import { NumberInput, type NumberInputProps } from "@mantine/core";

type AmountInputProps = Omit<NumberInputProps, "clampBehavior" | "allowNegative" | "allowDecimal" | "decimalScale" | "hideControls" | "step">;

/**
 * 金額輸入：畫面上的文字就是要驗證、要送出的值。
 * Mantine 預設 clampBehavior="blur" 會在失焦（含點儲存）時把 0 夾成 min，
 * allowNegative／allowDecimal 為 false 時會吃掉負號或小數點，都可能讓帳目默默變成另一個數字。
 * 這裡一律保留原始輸入，由各表單以 checkAmount／checkWholeNumber 依自己的規則顯示錯誤。
 * 扣款日、期數等非金額的整數欄位也用這個元件，避免超出範圍時被夾到邊界。
 */
export function AmountInput(props: AmountInputProps) {
  return <NumberInput {...props} clampBehavior="none" allowNegative allowDecimal hideControls step={1} />;
}
