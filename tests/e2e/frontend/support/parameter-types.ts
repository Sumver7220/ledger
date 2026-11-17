import { defineParameterType } from "playwright-bdd";
import { parseAmount, parseDate, parseMonth } from "../../shared/parse";

// DSL 佔位符對應的參數型別（與後端 support/parameter-types.ts 同一套）：
// - 加引號的佔位符 → `{string}`
// - 金額類（`{金額}`、`{付款合計}`、`{剩餘}`…）→ `{amount}`
// - 日期類（`{日期}`、`{結清日期}`）→ `{date}`
// - 月份類（`{月份}`、`{起月}`、`{總覽月份}`…）→ `{month}`
// - 整數類（`{日}`、`{期數}`、`{筆數}`…）→ `{int}`
// 螢幕尺寸、清單或其他自由文字佔位符依該列語意以 `{string}` 或自訂 regex 承接。

defineParameterType({
  name: "amount",
  regexp: /-?\d{1,3}(?:,\d{3})+|-?\d+/,
  transformer: parseAmount,
});

defineParameterType({
  name: "date",
  regexp: /\d{4}-\d{2}-\d{2}/,
  transformer: parseDate,
});

defineParameterType({
  name: "month",
  regexp: /\d{4} 年 \d{1,2} 月/,
  transformer: parseMonth,
});
