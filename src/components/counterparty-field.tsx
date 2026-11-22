"use client";

import { useEffect, useState, type FocusEvent, type ReactNode } from "react";
import { Autocomplete } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { counterpartyLabel } from "@/lib/debt-labels";
import { emptyCounterparty, matchCounterparty, type CounterpartyValue } from "@/lib/counterparty-choice";

type Counterparty = Schemas["Counterparty"];

// 表單開著的期間只讀一次。回應遺失後關掉再打開時，若重新讀到剛建立的對象，
// 送出內容就會從新名字變成現有對象，防重複鍵跟著改變而多記一筆。
export function useCounterparties() {
  const [items, setItems] = useState<Counterparty[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void fetch("/api/v1/counterparties", { cache: "no-store" }).catch(() => null).then(async (response) => {
      const result = response?.ok ? await response.json() as Schemas["CounterpartyList"] : null;
      if (!active) return;
      if (result) setItems(result.items);
      else setFailed(true);
    });
    return () => { active = false; };
  }, []);
  return { items, failed };
}

/**
 * 對象欄位：輸入名稱，完全符合現有的人時提示「會記到現有的…」，並可改成「是另一位同名的人」。
 * 介面和 Mantine 的 uncontrolled 輸入一致（defaultValue、onChange、error），可以直接接 form.getInputProps；
 * 其餘屬性（data-path、onBlur 等）交給輸入框。送出時用 counterpartyFromValue 算出要記到誰。
 */
export function CounterpartyField({ items, failed, label, ariaLabel, placeholder, autoFocusField, defaultValue, onChange, error, withAsterisk = true, ...inputProps }: {
  items: Counterparty[];
  failed: boolean;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  autoFocusField?: boolean;
  defaultValue?: CounterpartyValue;
  onChange?: (value: CounterpartyValue) => void;
  error?: ReactNode;
  withAsterisk?: boolean;
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
  onFocus?: (event: FocusEvent<HTMLInputElement>) => void;
  "data-path"?: string;
}) {
  const [value, setValue] = useState<CounterpartyValue>(defaultValue ?? emptyCounterparty());
  const change = (next: CounterpartyValue) => { setValue(next); onChange?.(next); };
  const match = matchCounterparty(items, value.text);
  const shown = counterpartyLabel(match ?? { name: value.text.trim() });
  return <div className="counterparty-field">
    <Autocomplete
      {...inputProps}
      name="counterparty" label={label} aria-label={ariaLabel ?? label} placeholder={placeholder ?? "姓名或稱呼"} withAsterisk={withAsterisk} error={error} maxLength={80}
      data-autofocus={autoFocusField || undefined}
      data={[...new Set(items.map(counterpartyLabel))]} value={value.text}
      onChange={(text) => change({ text, separate: false })}
    />
    {match && <p className="counterparty-hint" role="status">
      {value.separate ? <>會新增另一位同名的「{match.name}」。</> : <>會記到現有的「{shown}」。</>}
      <button type="button" onClick={() => change({ ...value, separate: !value.separate })}>{value.separate ? "改回現有的" : "是另一位同名的人"}</button>
    </p>}
    {failed && <p className="counterparty-hint" role="status">目前讀不到現有對象，這筆會新增一位。</p>}
  </div>;
}
