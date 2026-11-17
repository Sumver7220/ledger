# 退款 DSL

這個模組的專屬句型。跨模組共用句型見 [`../dsl.md`](../dsl.md)。對應 contract `groups/退款.yaml`。

## Given 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 已歸還 "{對象}" 的退款應退還 {金額}` | `使用者`：字串。<br>`對象`：字串。<br>`金額`：整數；歸還金額。 | 不支援 | `歸還日期`：今天。 | `怎麼做`：找出該對象方向 `refund_payable` 的往來，呼叫 `POST /debts/{debtId}/settlements`。`權威狀態落地`：`settlements` 新增一筆，掛在退款應退還往來上。`回寫`：往來最新版本。 |

## When 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 在 {日期} 對 "{項目}" 記下退款 {金額}` | `使用者`：字串。<br>`日期`：日期；退款日期。<br>`項目`：字串；原消費。<br>`金額`：整數；退款金額。 | 不支援 | 不帶分配（一般支出全額屬於自己）。 | `怎麼做`：呼叫 `POST /transactions/{transactionId}/refunds`。`權威狀態落地`：成功時 `refunds` 新增一筆、原交易 `amount` 不變；失敗時原消費與退款清單不變。`回寫`：`world.lastResponse`、`world.refunds[項目]`。 |
| `"{使用者}" 在 {日期} 對 "{項目}" 記下代墊退款 {金額}，分配如下：` | `使用者`：字串。<br>`日期`：日期；退款日期。<br>`項目`：字串；代墊付款。<br>`金額`：整數；退款金額。 | 支援：`分配`（必填，字串；`自己` 或對象名稱）、`金額`（必填，整數） | 表格沒有 `自己` 列時分給自己為 0。 | `怎麼做`：呼叫 `POST /transactions/{transactionId}/refunds`，帶 `selfAmount` 與各對象分配。`權威狀態落地`：成功時 `refunds`、`refund_allocations` 整組寫入，對象往來的退款抵減 = min(分配, 剩餘)，差額建立方向 `refund_payable` 的往來；失敗時原消費、退款與往來都不變。`回寫`：`world.lastResponse`、`world.refunds[項目]`。 |
| `"{使用者}" 把 "{項目}" {日期} 的退款改為 {金額}` | `使用者`：字串。<br>`項目`：字串。<br>`日期`：日期；要修改的退款日期。<br>`金額`：整數；新退款金額。 | 不支援 | `版本`：原交易目前版本。 | `怎麼做`：以 `world.refunds[項目][日期]` 呼叫 `PATCH /transactions/{id}/refunds/{refundId}`。`權威狀態落地`：成功時退款金額更新；失敗時不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 把 "{項目}" {日期} 的代墊退款改為 {金額}，分配如下：` | `使用者`：字串。<br>`項目`：字串；代墊付款。<br>`日期`：日期。<br>`金額`：整數；新退款金額。 | 支援：`分配`（必填，字串）、`金額`（必填，整數） | `版本`：原交易目前版本。 | `怎麼做`：呼叫 `PATCH /transactions/{id}/refunds/{refundId}` 帶新金額與分配。`權威狀態落地`：成功時退款抵減與退款應退還往來依新值重算；失敗時原消費、退款與往來都不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 修改 "{項目}" 一筆不存在的退款` | `使用者`：字串。<br>`項目`：字串。 | 不支援 | `退款識別`：隨機 UUID；金額 100。 | `怎麼做`：以隨機退款識別呼叫 `PATCH /transactions/{id}/refunds/{refundId}`。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 刪除 "{項目}" {日期} 的退款` | `使用者`：字串。<br>`項目`：字串。<br>`日期`：日期；退款日期。 | 不支援 | `版本`：原交易目前版本。 | `怎麼做`：呼叫 `DELETE /transactions/{id}/refunds/{refundId}`。`權威狀態落地`：成功時退款、分配與退款抵減撤回，該退款建立的退款應退還往來移除；失敗時都不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 刪除 "{項目}" 一筆不存在的退款` | `使用者`：字串。<br>`項目`：字串。 | 不支援 | `退款識別`：隨機 UUID。 | `怎麼做`：以隨機退款識別呼叫 `DELETE /transactions/{id}/refunds/{refundId}`。`回寫`：`world.lastResponse`。 |

## Then 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{對象}" 那筆 "{項目}" 代墊如下：` | `對象`：字串。<br>`項目`：字串；代墊付款。 | 支援：`項目`（必填，`原始金額`／`已還`／`退款抵減`／`剩餘`／`狀態`）、`金額`（必填，整數或 `已結清`／`未結清`） | 無 | `必查`：`再讀確認`：`GET /debts/{debtId}`（該代墊產生的往來）的 `originalAmount`、`settledAmount`、`refundOffsetAmount`、`remainingAmount`、狀態一致。`權威狀態`：`debts`、`settlements`、`refund_allocations.offset_amount` 重算一致。 |
