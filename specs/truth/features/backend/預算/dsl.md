# 預算 DSL

這個模組的專屬句型。跨模組共用句型見 [`../dsl.md`](../dsl.md)。對應 contract `groups/預算.yaml`。

## Given 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 的 {月份}預算已由上月複製` | `使用者`：字串。<br>`月份`：月份；目標月份。 | 不支援 | 無 | `怎麼做`：呼叫 `POST /budgets/{month}/copy-previous`。`權威狀態落地`：目標月份 `monthly_budgets`、`category_budgets` 與上月相同。`回寫`：`world.budgets[月份]`。 |

## When 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 儲存 {月份}預算如下：` | `使用者`：字串。<br>`月份`：月份。 | 支援：`項目`（必填，字串；`總支出預算`、`預計收入` 或分類名稱）、`金額`（必填，整數；0 為有效的預算 0，負數用來驗證拒絕） | 表格未列的項目為未設定；`版本`：該月目前版本（未設定時為 0）。 | `怎麼做`：以 `If-Match` 該月版本呼叫 `PUT /budgets/{month}` 整月取代。`權威狀態落地`：成功時只有該月的預算列被改寫；失敗時該月預算不變。`回寫`：`world.lastResponse`、`world.budgets[月份]`。 |
| `"{使用者}" 把上月預算複製到 {月份}` | `使用者`：字串。<br>`月份`：月份；目標月份。 | 不支援 | 無 | `怎麼做`：呼叫 `POST /budgets/{month}/copy-previous`。`權威狀態落地`：成功時目標月份得到副本；失敗時目標月份不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 查看 {月份}預算` | `使用者`：字串。<br>`月份`：月份。 | 不支援 | 無 | `怎麼做`：呼叫 `GET /budgets/{month}`。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 以月份 "{月份字串}" 查看預算` | `使用者`：字串。<br>`月份字串`：字串；原樣送出的月份，例如 `2026-13`。 | 不支援 | 無 | `怎麼做`：以原字串呼叫 `GET /budgets/{month}`。`回寫`：`world.lastResponse`。 |

## Then 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 的 {月份}預算設定如下：` | `使用者`：字串。<br>`月份`：月份。 | 支援：`項目`（必填，字串）、`金額`（必填，整數或 `未設定`） | 表格未列的分類應為未設定。 | `必查`：`再讀確認`：`GET /budgets/{month}` 的 `total.budgetAmount`、`expectedIncome` 與各分類 `budgetAmount` 一致。`權威狀態`：`monthly_budgets`、`category_budgets` 一致。 |
| `這次儲存附帶提醒 "{提醒}"` | `提醒`：字串；如 `分類預算合計 5,000 大於總支出預算 3,000`。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse` 為 2xx，`categorySumExceedsTotal = true`，`categoryBudgetSum` 與 `total.budgetAmount` 等於提醒中的兩個數字。`權威狀態`：預算已保存。 |
| `預算回傳提醒 "{提醒}"` | `提醒`：字串。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse.categorySumExceedsTotal = true`，`categoryBudgetSum` 與 `total.budgetAmount` 等於提醒中的兩個數字。 |
| `預算回傳預計收入 {預計收入}、實際收入 {實際收入}` | `預計收入`：整數。<br>`實際收入`：整數。 | 不支援 | 無 | `必查`：`呈現結果`：`expectedIncome`、`actualIncome` 分別一致。`權威狀態`：`monthly_budgets.expected_income` 與該月收入交易合計一致。 |
| `預算中 "{分類}" 標示 "{提示}"` | `分類`：字串。<br>`提示`：字串；`退款超過當月消費`。 | 不支援 | 無 | `必查`：`呈現結果`：該分類 `netNegative = true` 且 `used < 0`。 |
| `預算另列預計支出 "{計畫}" 第 {期別} 期 {金額}` | `計畫`：字串；分期名稱。<br>`期別`：整數。<br>`金額`：整數。 | 不支援 | 無 | `必查`：`呈現結果`：`upcomingInstallments.periods` 含該計畫該期與金額，`upcomingInstallments.amount` 包含此金額。`不該發生`：該分類 `used` 不含此金額。 |
| `預算回傳該月尚未設定，且上月可以複製` | 無 | 不支援 | 無 | `必查`：`呈現結果`：`configured = false`、`previousMonthCopyable = true`。`權威狀態`：`monthly_budgets` 沒有該月列。 |
