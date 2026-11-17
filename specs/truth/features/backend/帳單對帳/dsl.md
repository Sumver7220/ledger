# 帳單對帳 DSL

這個模組的專屬句型。跨模組共用句型見 [`../dsl.md`](../dsl.md)。對應 contract `groups/帳單對帳.yaml`。帳單 CSV 一律由 fixture 依 DataTable 產生 UTF-8、逗號分隔的合成檔（NFR-001 未定前只驗這一種格式）；帳單列以 `"{摘要}"`（商店欄）指稱。

## Given 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{付款來源}" 的 {月份}帳單 CSV 內容如下：` | `付款來源`：字串。<br>`月份`：月份；帳單月份。 | 支援：表頭即 CSV 欄名，每列即 CSV 一列；值原樣寫入（含小數、負數與非法日期） | 無 | `怎麼做`：產生合成 CSV 檔存入 `world.csvFiles[付款來源]`。`權威狀態落地`：只準備檔案，不呼叫 API。`回寫`：`world.csvFiles[付款來源]`。 |
| `"{使用者}" 已上傳 "{付款來源}" 的帳單，摘要欄位對應為 "{欄位}"：` | `使用者`：字串。<br>`付款來源`：字串。<br>`欄位`：字串；摘要對應的 CSV 欄名。 | 支援：同 CSV 內容表格 | 日期欄 = `交易日`，金額欄 = `消費金額`。 | `怎麼做`：產生 CSV，呼叫 `POST /statement-imports`，再以 `PUT …/column-mapping` 設定摘要欄。`權威狀態落地`：`statement_imports` 一筆 `preview` 狀態批次。`回寫`：`world.batches.current`。 |
| `"{使用者}" 已確認匯入 "{付款來源}" 的帳單：` | `使用者`：字串。<br>`付款來源`：字串。 | 支援：同 CSV 內容表格 | 摘要欄 = `商店`。 | `怎麼做`：上傳、設定摘要欄為 `商店`，再呼叫 `POST …/confirm`。`權威狀態落地`：批次 `confirmed`，`statement_import_rows` 各列已判定。`回寫`：`world.batches.current`、`world.importRows[摘要]`。 |
| `"{使用者}" 已確認匯入 "{付款來源}" 的另一份帳單：` | `使用者`：字串。<br>`付款來源`：字串。 | 支援：同 CSV 內容表格 | 摘要欄 = `商店`。 | `怎麼做`：同上，但存為另一個批次。`權威狀態落地`：第二個批次 `confirmed`。`回寫`：`world.batches.other`、`world.importRows[摘要]`。 |
| `"{使用者}" 已確認匯入這批帳單` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：對 `world.batches.current` 呼叫 `POST …/confirm`。`權威狀態落地`：批次 `confirmed`。`回寫`：`world.importRows[摘要]`。 |
| `"{使用者}" 已把 "{摘要}" 這一列補記為分類 "{分類}"` | `使用者`：字串。<br>`摘要`：字串。<br>`分類`：字串。 | 不支援 | `項目`：同摘要。 | `怎麼做`：呼叫 `POST …/rows/{rowId}/backfill`。`權威狀態落地`：該列 `backfilled`，新增一筆 `channel = csv` 支出。`回寫`：`world.transactions[摘要]`。 |
| `"{使用者}" 已忽略 "{摘要}" 這一列` | `使用者`：字串。<br>`摘要`：字串。 | 不支援 | 無 | `怎麼做`：呼叫 `POST …/rows/{rowId}/ignore`。`權威狀態落地`：該列 `ignored`。 |
| `"{使用者}" 已把 "{摘要}" 這一列連到 "{項目}"` | `使用者`：字串。<br>`摘要`：字串。<br>`項目`：字串；既有交易。 | 不支援 | 無 | `怎麼做`：呼叫 `POST …/rows/{rowId}/link`。`權威狀態落地`：該列 `linked`、`transaction_id` 指向該交易。 |
| `"{使用者}" 已選擇付款來源 "{付款來源}" 並再次上傳同一份帳單` | `使用者`：字串。<br>`付款來源`：字串。 | 不支援 | 無 | `怎麼做`：以同一份 CSV 內容再次呼叫 `POST /statement-imports`，設定同樣的摘要欄。`權威狀態落地`：新增一個 `preview` 批次。`回寫`：`world.batches.reupload`。 |

## When 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 選擇付款來源 "{付款來源}" 並上傳這份帳單` | `使用者`：字串。<br>`付款來源`：字串。 | 不支援 | 使用 `world.csvFiles[付款來源]`。 | `怎麼做`：以 multipart 呼叫 `POST /statement-imports`。`權威狀態落地`：成功時新增 `preview` 批次，不新增交易；失敗時不新增批次。`回寫`：`world.lastResponse`、`world.batches.current`。 |
| `"{使用者}" 選擇付款來源 "{付款來源}" 並再次上傳同一份帳單` | `使用者`：字串。<br>`付款來源`：字串。 | 不支援 | 使用上一個已確認批次的 CSV。 | `怎麼做`：以相同 CSV 呼叫 `POST /statement-imports`。`權威狀態落地`：新增 `preview` 批次。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 把這批帳單的摘要欄位對應為 "{欄位}"` | `使用者`：字串。<br>`欄位`：字串；CSV 欄名。 | 不支援 | `版本`：批次目前版本。 | `怎麼做`：呼叫 `PUT /statement-imports/{batchId}/column-mapping`。`權威狀態落地`：預覽中時欄位對應更新；已確認時批次不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 確認匯入這批帳單` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：對 `world.batches.current` 呼叫 `POST …/confirm`。`權威狀態落地`：成功時各列判定保存，不新增任何交易；失敗時批次與帳本不變。`回寫`：`world.lastResponse`、`world.importRows[摘要]`。 |
| `"{使用者}" 確認匯入再次上傳的帳單` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：對 `world.batches.reupload` 呼叫 `POST …/confirm`。`權威狀態落地`：先前已處理的列標為 `duplicate` 並沿用前次結果，不新增交易。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 重試這批帳單` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：對 `world.batches.current` 呼叫 `POST …/retry`。`權威狀態落地`：只重新判定 `unprocessable` 列；其他列與交易不變；未確認時不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 把 "{摘要}" 這一列連到 "{項目}"` | `使用者`：字串。<br>`摘要`：字串。<br>`項目`：字串；既有交易。 | 不支援 | 無 | `怎麼做`：呼叫 `POST …/rows/{rowId}/link`，帶 `transactionId`。`權威狀態落地`：成功時該列 `linked`、交易對帳狀態為已對帳（整組）；失敗時列與交易不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 把 "{摘要}" 這一列補記為分類 "{分類}"` | `使用者`：字串。<br>`摘要`：字串。<br>`分類`：字串。 | 不支援 | `項目`：同摘要。 | `怎麼做`：呼叫 `POST …/rows/{rowId}/backfill`。`權威狀態落地`：成功時新增一筆 `csv` 支出並將列標為 `backfilled`（整組）；失敗時列與交易數不變。`回寫`：`world.lastResponse`、`world.transactions[摘要]`。 |
| `"{使用者}" 忽略 "{摘要}" 這一列` | `使用者`：字串。<br>`摘要`：字串。 | 不支援 | 無 | `怎麼做`：呼叫 `POST …/rows/{rowId}/ignore`。`權威狀態落地`：成功時該列 `ignored`；帳本收支不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 把 "{摘要}" 這一列連到原消費 "{項目}"` | `使用者`：字串。<br>`摘要`：字串；退款列。<br>`項目`：字串；原消費。 | 不支援 | 退款日期 = 列日期；退款金額 = 列金額絕對值。 | `怎麼做`：呼叫 `POST …/rows/{rowId}/refund`，帶原消費識別。`權威狀態落地`：成功時依退款規則建立 `refunds` 並將列標為 `refund_resolved`（整組）；失敗時列、原消費與往來不變。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 查看一個不存在的帳單批次` | `使用者`：字串。 | 不支援 | `目標`：隨機 UUID。 | `怎麼做`：呼叫 `GET /statement-imports/{batchId}`。`回寫`：`world.lastResponse`。 |

## Then 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `帳單預覽如下：` | 無 | 支援：`項目`（必填，`欄位`／`筆數`／`日期範圍`／`付款來源`／`狀態`）、`值`（必填，字串） | 無 | `必查`：`呈現結果`：`world.lastResponse` 的 `detectedColumns`、`rowCount`、`dateFrom`／`dateTo`、付款來源名稱與 `status` 一致（日期範圍只計可解析的日期）。`權威狀態`：`statement_imports` 同值。 |
| `帳單預覽的第 {列號} 列摘要為 "{摘要}"、金額為 {金額}` | `列號`：整數。<br>`摘要`：字串。<br>`金額`：整數。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse.rows[列號-1]` 的 `description`、`amount` 一致。`再讀確認`：`GET /statement-imports/{batchId}` 同值。 |
| `帳單預覽的每一列都標示為先前已處理過` | 無 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse.rows[*].status` 皆為 `duplicate`，且 `previousResult` 不為 null。 |
| `各列判定如下：` | 無 | 支援：`交易日`、`商店`、`金額`、`判定`（皆必填）、`原因或候選`（選填；疑似相符時為候選交易，無法處理時為原因） | 無 | `必查`：`再讀確認`：`GET /statement-imports/{batchId}` 各列 `status`、`reason`、`candidates` 與表格一致，列數相同。`權威狀態`：`statement_import_rows` 一致。 |
| `再次匯入的各列都標示為重複，並沿用前次結果：` | 無 | 支援：`商店`（必填）、`前次結果`（必填，處理狀態） | 無 | `必查`：`再讀確認`：再次匯入批次的每列 `status = duplicate`，且其 `previousResult.status` 與表格一致。`不該發生`：前次列狀態未被改動。 |
| `"{使用者}" 取消這批帳單的預覽` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：呼叫 `DELETE /statement-imports/{batchId}`，把回應存入 `world.lastResponse`。 |
| `這批帳單已不存在` | 無 | 不支援 | 無 | `權威狀態`：`statement_imports` 與 `statement_import_rows` 都沒有該批次。 |
| `"{使用者}" 已以來源事件 "{事件}" 確認匯入這批帳單` | `使用者`、`事件`：字串。 | 不支援 | 無 | `怎麼做`：帶 `Idempotency-Key` 呼叫 `POST …/confirm`，首次應成功並記下回應。 |
| `"{使用者}" 以來源事件 "{事件}" 確認匯入這批帳單` | 同上 | 不支援 | 無 | `怎麼做`：同上呼叫一次，把回應存入 `world.lastResponse`。 |
| `"{使用者}" 已選擇付款來源 "{付款來源}" 並上傳第二份相同的帳單預覽` | `使用者`、`付款來源`：字串。 | 不支援 | 無 | `怎麼做`：以相同內容再呼叫一次 `POST /statement-imports`，不確認。 |
| `"{使用者}" 確認匯入第二份相同的帳單預覽` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：呼叫第二份的 `POST …/confirm`。 |
| `第二份帳單的每一列都標示為重複` | 無 | 不支援 | 無 | `必查`：回應每一列 status 都是 duplicate，且有前次結果。 |
| `補記的 "{摘要}" 付款方式是信用卡` | `摘要`：字串。 | 不支援 | 無 | `權威狀態`：`transactions.payment_method` 是 credit_card。 |

## 復原帳單列句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | Cucumber 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 已把 "{摘要}" 這一列連到原消費 "{項目}"` | `使用者`、`摘要`、`項目`：字串。 | 不支援 | 無 | `Arrange 來源`：`POST /statement-imports/{batchId}/rows/{rowId}/refund`，成功後把退款記進 `world.refunds[項目]`（日期為帳單列日期）。 |
| `"{使用者}" 復原 "{摘要}" 這一列` | `使用者`、`摘要`：字串。 | 不支援 | 無 | `動作`：`POST /statement-imports/{batchId}/rows/{rowId}/undo`，回寫 `world.lastResponse`。`權威狀態`：成功時列不再關聯交易或退款；失敗時帳本不變。 |
