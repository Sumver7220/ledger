import type { Schemas } from "@/contracts";
import { counterpartyLabel } from "./debt-labels";

type Counterparty = Schemas["Counterparty"];

/** 對象欄位的值：輸入的文字，以及輸入符合現有的人時，使用者是否表示「是另一位同名的人」。 */
export type CounterpartyValue = { text: string; separate: boolean };

export const emptyCounterparty = (): CounterpartyValue => ({ text: "", separate: false });

/** 輸入（去掉前後空白）和某個人的顯示名稱完全相同才算；同名的人以「（第 N 位）」區分。 */
export function matchCounterparty(items: Counterparty[], text: string) {
  const typed = text.trim();
  return items.find((item) => counterpartyLabel(item) === typed);
}

/** 送出用：符合現有的人就記到那個人；選了「另一位同名的人」或沒有符合時，用名字建立新的人。 */
export function counterpartyFromValue(items: Counterparty[], value: CounterpartyValue): { counterpartyId: string } | { newName: string } {
  const match = matchCounterparty(items, value.text);
  if (match && !value.separate) return { counterpartyId: match.counterpartyId };
  return { newName: (match?.name ?? value.text).trim() };
}
