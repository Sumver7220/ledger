"use client";

import { useId, useState, type ReactNode } from "react";
import { MAX_EXPRESSION_LENGTH } from "../domain/amount-expression";
import { amountDisplay } from "./entry-amount";

/** 按「存並記下一筆」留下的金額打運算符號時，接在後面算；打數字則整個換掉（TX-F51）。 */
const continueExpression = (previous: string, next: string, fresh: boolean) =>
  fresh && /^[÷×−+\-*/xX]$/.test(next) ? previous + next : next;

/**
 * 金額欄位：畫面上是算好的大字與算式，上面疊一個看不見文字的輸入框，值是使用者打的原文。
 * keypad 為 true 時 inputMode 是 none，點了不會叫出系統鍵盤（NV-F22）；接實體鍵盤仍然可以打字。
 */
export function EntryAmountField({ value, onChange, onFocus, onBlur, error, keypad, fresh, ...rest }: {
  value: string;
  onChange: (value: string) => void;
  onFocus?: (event: React.FocusEvent<HTMLInputElement>) => void;
  onBlur?: (event: React.FocusEvent<HTMLInputElement>) => void;
  error?: ReactNode;
  keypad: boolean;
  fresh: boolean;
  "data-path"?: string;
}) {
  const id = useId();
  const [allSelected, setAllSelected] = useState(false);
  const { total, expression, problem } = amountDisplay(value);
  const message = problem ?? error;
  const size = total.length > 12 ? "small" : total.length > 9 ? "medium" : undefined;

  return <div className="entry-amount" data-empty={value ? undefined : "true"} data-selected={allSelected ? "true" : undefined}>
    {message
      ? <p className="mantine-InputWrapper-error entry-amount-error" id={`${id}-error`}>{message}</p>
      : <span className="entry-amount-expression" data-long={expression.length > 14 ? "true" : undefined} aria-hidden="true">{expression}</span>}
    <strong className="entry-amount-total" id={`${id}-total`} data-size={size}>{total}</strong>
    <input
      {...rest} name="amount" type="text" aria-label="金額（元）" data-autofocus autoComplete="off" enterKeyHint="done"
      inputMode={keypad ? "none" : "decimal"} maxLength={MAX_EXPRESSION_LENGTH} value={value}
      aria-invalid={message ? true : undefined} aria-describedby={message ? `${id}-error` : `${id}-total`}
      onChange={(event) => onChange(continueExpression(value, event.currentTarget.value, fresh))}
      onFocus={onFocus} onBlur={onBlur}
      onSelect={(event) => {
        // 看不見的文字和大字對不齊，游標固定在最後；整段選取時把大字反白。
        const { value: text, selectionStart, selectionEnd } = event.currentTarget;
        const all = text.length > 0 && selectionStart === 0 && selectionEnd === text.length;
        setAllSelected(all);
        if (!all && (selectionStart !== text.length || selectionEnd !== text.length)) event.currentTarget.setSelectionRange(text.length, text.length);
      }}
    />
  </div>;
}
