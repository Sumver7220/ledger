import { defineParameterType } from "@cucumber/cucumber";
import { parseAmount, parseDate, parseMonth } from "../../shared/parse";

// DSL 佔位符對應的 cucumber 參數型別。寫 stepdef 時把 dsl.md 句型的佔位符換成下列型別：
// - 加引號的佔位符（`"{使用者}"`、`"{項目}"`、`"{錯誤}"`…）→ `{string}`
// - 金額類（`{金額}`、`{待收回}`、`{淨額}`、`{剩餘}`…）→ `{amount}`，可含千分位與負號
// - 日期類（`{日期}`、`{到期日}`）→ `{date}`，`YYYY-MM-DD`
// - 月份類（`{月份}`、`{起月}`、`{迄月}`、`{分期起月}`…）→ `{month}`，`2026 年 10 月` 轉為 `2026-10`
// - 整數類（`{日}`、`{期數}`、`{期別}`、`{筆數}`、`{版本}`…）→ `{int}`
// 清單類或其他自由文字佔位符依該列語意以 `{string}` 或自訂 regex 承接。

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
