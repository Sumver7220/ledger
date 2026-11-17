# 捷徑 DSL

這個模組的專屬句型。跨模組共用句型見 [`../dsl.md`](../dsl.md)。對應 contract `groups/捷徑.yaml`。

捷徑的請求不帶 session cookie，只帶設定碼的金鑰（`Authorization: Bearer {金鑰}`，設定碼 `|` 之後的部分）。設定碼由 Given 以使用者 session 呼叫 `POST /shortcut-tokens` 產生，存在 `world.memo.shortcutCodes[使用者]`。

捷徑記帳句型的分類與付款來源以名稱原樣送出，**不**依共通約定自動建立參照資料：句子要測的就是選單標籤對不上時的結果。

## Given 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 已產生捷徑設定碼` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：以該使用者 session 呼叫 `POST /shortcut-tokens`，確認 201。`權威狀態落地`：`shortcut_tokens` 新增一列，`token_hash` 為金鑰的 SHA-256、`revoked_at` 為 null。`回寫`：`world.memo.shortcutCodes[使用者]`（設定碼）與 `world.memo.shortcutTokenIds[使用者]`。 |
| `"{使用者}" 已撤銷捷徑設定碼` | `使用者`：字串。 | 不支援 | 撤銷該使用者最近產生的設定碼。 | `怎麼做`：以該使用者 session 呼叫 `DELETE /shortcut-tokens/{tokenId}`，確認 204。`權威狀態落地`：該列 `revoked_at` 不為 null。 |
| `捷徑已以來源事件 "{事件}" 代 "{使用者}" 記下支出 "{項目}" {金額}` | `事件`：字串；Idempotency-Key。<br>`使用者`、`項目`：字串。<br>`金額`：整數。 | 不支援 | `分類`：`"餐飲"`。`付款來源`：`"現金"`。 | `怎麼做`：以設定碼與 `Idempotency-Key = 事件` 呼叫 `POST /shortcut/entries`，確認 201。`權威狀態落地`：`transactions` 新增一筆，`source_event_receipts` 以 `channel = shortcut` 記錄該事件。`回寫`：`world.sourceEventResponses[事件]`（狀態碼與本體）。 |
| `捷徑以來源事件 "{事件}" 代 "{使用者}" 記下支出 "{項目}" {金額} 時暫時無法保存` | 同上。 | 不支援 | 同上。 | `怎麼做`：啟用一次性寫入故障注入，以設定碼與 `Idempotency-Key = 事件` 呼叫 `POST /shortcut/entries`，確認 503 且 `error.retryable = true`，最後關閉故障注入。`權威狀態落地`：不新增交易，`source_event_receipts` 沒有該事件。 |
| `Apple Pay 已以來源事件 "{事件}" 觸發 "{使用者}" 的捷徑，金額 "{金額文字}"、商家 "{商家}"、卡片 "{卡片}"、日期 "{日期}"` | `事件`、`使用者`、`金額文字`、`商家`、`卡片`：字串。<br>`日期`：`YYYY-MM-DD`。 | 不支援 | 無 | `怎麼做`：比照捷徑檔的 Apple Pay 送出內容，以設定碼與 `Idempotency-Key = 事件` 呼叫 `POST /shortcut/entries`，送 `kind = expense`、`amount`、`merchant`、`card`、`transactionDate`，確認 201。`權威狀態落地`：`transactions` 新增一筆，`source_event_receipts` 以 `channel = shortcut` 記錄該事件。`回寫`：`world.sourceEventResponses[事件]`。 |

## When 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `捷徑以 "{使用者}" 的設定碼讀取記帳選單` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：以設定碼呼叫 `GET /shortcut/options`。`權威狀態落地`：查詢不改帳務資料。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 用捷徑記下支出 "{項目}" {金額}，分類 "{分類}"，付款來源 "{付款來源}"` | `使用者`、`項目`、`分類`、`付款來源`：字串。<br>`金額`：整數。 | 不支援 | 不帶記帳日期（今天）。不帶 Idempotency-Key。 | `怎麼做`：先取操作前快照，再以設定碼呼叫 `POST /shortcut/entries`，`title`、`amount`、`category`、`paymentSource` 原樣送出。`權威狀態落地`：成功時 `transactions` 新增一筆 `created_via = shortcut`；失敗時不新增。`回寫`：`world.lastResponse`；成功時 `world.transactions[項目]`。 |
| `Apple Pay 刷卡觸發 "{使用者}" 的捷徑，金額 "{金額文字}"、商家 "{商家}"、卡片 "{卡片}"` | `使用者`、`商家`、`卡片`：字串。<br>`金額文字`：字串；Wallet 交易的金額，例如 `NT$1,234.00`。 | 不支援 | 不帶項目、分類、付款來源與記帳日期。 | `怎麼做`：先取操作前快照，再以設定碼呼叫 `POST /shortcut/entries`，送 `amount`（字串原樣）、`merchant`、`card`。`權威狀態落地`：成功時 `transactions` 新增一筆，項目為商家；失敗時不新增。`回寫`：`world.lastResponse`；成功時 `world.transactions[商家]`。 |
| `"{使用者}" 用捷徑記下支出，內容如下：` | `使用者`：字串。 | 支援：`欄位`（必填；`品項`、`金額`、`商家`、`日期`、`分類`、`付款來源`）、`值`（必填） | 沒寫的欄位不送。不帶 Idempotency-Key。 | `怎麼做`：先取操作前快照，再以設定碼呼叫 `POST /shortcut/entries`，`kind = expense`，各欄位對應 `title`、`amount`（整數）、`merchant`、`transactionDate`、`category`、`paymentSource`。`權威狀態落地`：成功時 `transactions` 新增一筆 `created_via = shortcut`；失敗時不新增。`回寫`：`world.lastResponse`；成功時 `world.transactions[品項]`。 |
| `"{使用者}" 用捷徑記下收入 "{項目}" {金額}，分類 "{分類}"` | `使用者`、`項目`、`分類`：字串。<br>`金額`：整數。 | 不支援 | 不帶商家、付款來源與記帳日期。 | `怎麼做`：先取操作前快照，再以設定碼呼叫 `POST /shortcut/entries`，`kind = income`。`權威狀態落地`：成功時 `transactions` 新增一筆一般收入；失敗時不新增。`回寫`：`world.lastResponse`；成功時 `world.transactions[項目]`。 |
| `有人拿 "{使用者}" 的捷徑設定碼讀取所有紀錄` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：不帶 session，只以設定碼的 `Authorization: Bearer` 呼叫 `GET /records`。`權威狀態落地`：查詢不改狀態。`回寫`：`world.lastResponse`。 |
| `捷徑以來源事件 "{事件}" 代 "{使用者}" 記下支出 "{項目}" {金額}` | 同 Given。 | 不支援 | 同 Given。 | `怎麼做`：同 Given 送出一次，把回應存入 `world.lastResponse`（含 `Idempotent-Replayed` 標頭）。`權威狀態落地`：同一事件已成功處理過時不新增交易。 |
| `捷徑以來源事件 "{事件}" 從待送檔補送 Apple Pay 刷卡，金額 "{金額文字}"、商家 "{商家}"、卡片 "{卡片}"、日期 "{日期}"` | 同 Apple Pay 的 Given。 | 不支援 | 待送檔沒有的欄位（`title`、`category`、`paymentSource`）送空字串。 | `怎麼做`：比照捷徑檔的補送內容，以設定碼與 `Idempotency-Key = 事件` 呼叫 `POST /shortcut/entries`，送補送欄位的聯集（`kind`、`amount`、`title`、`merchant`、`transactionDate`、`category`、`paymentSource`、`card`）。`權威狀態落地`：同一事件已成功處理過時不新增交易。`回寫`：`world.lastResponse`。 |

## Then 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `捷徑回覆 "{訊息}"` | `訊息`：字串；捷徑顯示的通知。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse.body.message` 與訊息完全相同（成功與錯誤回應都在最上層帶 `message`）。 |
| `記帳選單如下：` | 無 | 支援：`選單`（必填；`分類`、`付款來源`、`預設分類`、`預設付款來源`）、`選項`（必填；清單以「、」分隔，不比順序；預設值空白表示 null） | 無 | `必查`：`呈現結果`：`world.lastResponse` 為 200，`categories`、`paymentSources`、`defaults` 與表格一致。`權威狀態`：`categories` 未封存支出分類、`payment_sources` 未封存付款來源的名稱與選項一致。 |
| `記帳選單的兩層分類如下：` | 無 | 支援：`類型`（必填，`支出`／`收入`）、`大類`（必填，大類標籤）、`子類別`（選填；子類別的完整標籤以「、」分隔，不比順序；空白表示沒有第二層） | 無 | `必查`：`呈現結果`：`world.lastResponse` 為 200；各類型的 `categoryMenus.{expense|income}.groups` 恰為表格中該類型的大類（不比順序）；有子類別的大類，`subcategories[大類]` 第一個是大類本身、其餘恰為表格的子類別；沒有子類別的大類，`subcategories[大類]` 為空陣列。`權威狀態`：`categories` 中各子類別的 `parent_category_id` 指向該大類、類型相同且都未封存。 |
| `捷徑收到與來源事件 "{事件}" 前次相同的回覆` | `事件`：字串。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse` 的狀態碼與本體和 `world.sourceEventResponses[事件]` 相同，且 `Idempotent-Replayed: true`。`權威狀態`：`source_event_receipts` 中 `channel = shortcut`、該事件仍只有一列。 |
