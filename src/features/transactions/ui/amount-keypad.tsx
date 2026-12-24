import { Delete } from "lucide-react";
import { OPERATORS, type AmountKey } from "../domain/amount-expression";

const KEYS: AmountKey[] = ["7", "8", "9", "÷", "4", "5", "6", "×", "1", "2", "3", "−", "clear", "0", "backspace", "+"];
const NAMES: Partial<Record<AmountKey, string>> = { "÷": "除", "×": "乘", "−": "減", "+": "加", clear: "清除金額", backspace: "刪一格" };
const isOperator = (key: AmountKey) => (OPERATORS as readonly string[]).includes(key);

/** 手機的金額鍵盤。按下時不搶焦點，由表單決定焦點放哪裡。 */
export function AmountKeypad({ onPress }: { onPress: (key: AmountKey) => void }) {
  return <div className="entry-keypad" role="group" aria-label="金額鍵盤">
    {KEYS.map((key) => <button
      key={key} type="button" aria-label={NAMES[key] ?? key}
      className={isOperator(key) ? "entry-key entry-key-operator" : "entry-key"}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => onPress(key)}
    >{key === "clear" ? <span className="entry-key-text">清除</span> : key === "backspace" ? <Delete strokeWidth={1.75} aria-hidden="true" /> : key}</button>)}
  </div>;
}
