# 互相查看 DSL

這個模組的專屬句型。跨模組共用句型見 [`../dsl.md`](../dsl.md)；捷徑記帳句型沿用 [`../捷徑/dsl.md`](../捷徑/dsl.md)。對應 contract `groups/互相查看.yaml`，以及各讀取操作的 `ledgerId` 查詢參數（`components/parameters.yaml#/viewLedgerId`）。

## 權威狀態

- `partner_invites`：配對邀請碼。欄位 `code`、`created_by_user_id`、`created_at`、`expires_at`（產生後 24 小時）、`used_at`、`used_by_user_id`、`revoked_at`。與註冊邀請的 `invites` 是不同的表。
- `partner_pairs`：配對。欄位 `user_a_id`、`user_b_id`（兩者排序後存，避免同一對存兩列）、`paired_at`、`unpaired_at`。一個帳號同時最多出現在一列 `unpaired_at` 為 null 的配對裡（配對時依序鎖住兩個帳號的 `user` 列後再檢查，`user_a_id`、`user_b_id` 各自另有未解除配對的部分唯一索引）。
- 「可用的配對邀請碼」：`partner_invites` 中 `used_at`、`revoked_at` 為 null 且 `expires_at` 晚於今天時鐘的列。

## 操作前快照

本模組的 When 在送出前，同時對句中**每一位**使用者的帳本取共用 DSL 定義的帳務表快照，存入 `world.beforeSnapshots[使用者]`；`world.beforeSnapshot` 仍為句首使用者的快照，讓共用 Then 照常使用。

## 畫面與端點對照

`{畫面}` 參數對應的讀取端點（月份一律帶 `month=2026-11`）：

| 畫面 | 端點 |
| --- | --- |
| `本月總覽` | `GET /overview` |
| `所有紀錄` | `GET /records` |
| `分析` | `GET /analysis` |
| `當月支出` | `GET /analysis/month` |
| `月預算` | `GET /budgets/2026-11` |
| `固定與分期` | `GET /plans` |
| `分類與付款來源` | `GET /settings` |
| `往來款` | `GET /debts` |

## Given 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 已產生配對邀請碼` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：以該使用者 session 呼叫 `POST /partner/invite`，確認 201。`權威狀態落地`：`partner_invites` 該使用者有一列可用的邀請碼。`回寫`：`world.memo.partnerCodes[使用者]`。 |
| `"{使用者}" 已重新產生配對邀請碼` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：把目前的邀請碼移到 `world.memo.previousPartnerCodes[使用者]`，再呼叫 `POST /partner/invite`，確認 201。`權威狀態落地`：舊列 `revoked_at` 不為 null，新列可用。`回寫`：`world.memo.partnerCodes[使用者]`。 |
| `"{使用者}" 已作廢配對邀請碼` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：把目前的邀請碼移到 `world.memo.previousPartnerCodes[使用者]`，再呼叫 `DELETE /partner/invite`，確認 200。`權威狀態落地`：該列 `revoked_at` 不為 null。 |
| `"{使用者}" 的配對邀請碼已到期` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：直接把資料庫中該使用者可用邀請碼的 `expires_at` 改為測試時鐘的前一秒。`權威狀態落地`：該使用者沒有可用的邀請碼。 |
| `"{使用者}" 已輸入 "{擁有者}" 的配對邀請碼` | `使用者`、`擁有者`：字串。 | 不支援 | 無 | `怎麼做`：以使用者 session、`world.memo.partnerCodes[擁有者]` 呼叫 `POST /partner/accept`，確認 200。`權威狀態落地`：`partner_pairs` 新增一列兩人的配對。 |
| `"{甲}" 和 "{乙}" 已互相查看帳本` | `甲`、`乙`：字串。 | 不支援 | 無 | `怎麼做`：甲呼叫 `POST /partner/invite`，乙以該邀請碼呼叫 `POST /partner/accept`，皆確認成功。`權威狀態落地`：`partner_pairs` 有兩人 `unpaired_at` 為 null 的一列。`回寫`：`world.ledgers[甲]`、`world.ledgers[乙]`（帳本識別，取自 `GET /partner` 的 `partner.ledgerId`）。 |
| `"{使用者}" 已解除互相查看` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：以使用者 session 呼叫 `DELETE /partner`，確認 200。`權威狀態落地`：該配對 `unpaired_at` 不為 null。 |
| `"{使用者}" 已產生註冊邀請` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：以使用者 session 呼叫 `POST /invite`，確認 201。`回寫`：`world.memo.signUpInviteCodes[使用者]`。 |

## When 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 產生配對邀請碼` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：取快照後呼叫 `POST /partner/invite`。`回寫`：`world.lastResponse`；成功時 `world.memo.partnerCodes[使用者]`。 |
| `"{使用者}" 輸入 "{擁有者}" 的配對邀請碼` | `使用者`、`擁有者`：字串；擁有者可以是使用者自己。 | 不支援 | 無 | `怎麼做`：取快照後以使用者 session 呼叫 `POST /partner/accept`，`code = world.memo.partnerCodes[擁有者]`。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 輸入 "{擁有者}" 原本的配對邀請碼` | 同上。 | 不支援 | 無 | `怎麼做`：同上，但 `code = world.memo.previousPartnerCodes[擁有者]`。 |
| `"{使用者}" 以小寫並夾雜空白與連字號輸入 "{擁有者}" 的配對邀請碼` | 同上。 | 不支援 | 無 | `怎麼做`：把邀請碼轉小寫，前後加空白、中間插入一個 `-` 與一個空白（例如 `abc - def`），再呼叫 `POST /partner/accept`。 |
| `"{使用者}" 拿 "{擁有者}" 的註冊邀請碼來配對` | 同上。 | 不支援 | 無 | `怎麼做`：以 `code = world.memo.signUpInviteCodes[擁有者]` 呼叫 `POST /partner/accept`。 |
| `"{使用者}" 解除互相查看` | `使用者`：字串。 | 不支援 | 無 | `怎麼做`：取句中使用者與其配對對象（若有）的快照後，呼叫 `DELETE /partner`。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 查看 "{擁有者}" 的 "{畫面}"` | `使用者`、`擁有者`：字串。<br>`畫面`：見「畫面與端點對照」。 | 不支援 | 無 | `怎麼做`：以使用者 session 呼叫該畫面的端點，帶 `ledgerId = world.ledgers[擁有者]`（還沒取得時直接查資料庫 `ledgers.owner_user_id`）。`權威狀態落地`：查詢不改任何帳本。`回寫`：`world.lastResponse`、`world.memo.viewedScreen`。 |
| `"{使用者}" 查看 "{擁有者}" 的 "{項目}" 明細` | `使用者`、`擁有者`、`項目`：字串。 | 不支援 | 無 | `怎麼做`：以使用者 session 呼叫 `GET /transactions/{world.transactions[項目].id}?ledgerId=`。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 在 "{擁有者}" 的所有紀錄搜尋 "{關鍵字}"` | `使用者`、`擁有者`、`關鍵字`：字串。 | 不支援 | 無 | `怎麼做`：呼叫 `GET /records?q={關鍵字}&ledgerId=`。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 帶著 "{擁有者}" 的帳本{操作}` | `使用者`、`擁有者`：字串。<br>`操作`：下列之一：`記一筆支出 "{項目}" {金額}`（`POST /transactions`，分類餐飲、付款來源現金）、`把 "{項目}" 的金額改成 {金額}`（`PATCH /transactions/{id}`，帶目前 `If-Match`）、`刪除 "{項目}"`（`DELETE /transactions/{id}`，帶目前 `If-Match`）、`新增支出分類 "{名稱}"`（`POST /categories`）、`修改 {月份}的總預算`（`PUT /budgets/{month}`，總支出預算改為 1）。 | 不支援 | 無 | `怎麼做`：先取兩人快照，再以使用者 session 送出該寫入請求，查詢字串帶 `ledgerId = world.ledgers[擁有者]`；建立類照常帶新的 `Idempotency-Key`。`回寫`：`world.lastResponse`。 |
| `"{使用者}" 用 "{項目}" 的識別把金額改成 {金額}` | `使用者`、`項目`：字串。<br>`金額`：整數。 | 不支援 | 無 | `怎麼做`：先取句中使用者與項目擁有者的快照，以使用者 session、**不帶** `ledgerId` 呼叫 `PATCH /transactions/{id}`，帶該交易目前的 `If-Match`。`回寫`：`world.lastResponse`。 |

## Then 句型

| DSL 句型 | Gherkin 參數 | Data Table 參數 | 預設參數 | StepDef 實作語意 |
| --- | --- | --- | --- | --- |
| `"{使用者}" 有一組 24 小時後到期的配對邀請碼` | `使用者`：字串。 | 不支援 | 無 | `必查`：`再讀確認`：`GET /partner` 的 `invite.code` 符合 6 碼格式，`expiresAt - createdAt` 為 24 小時，`partner` 為 null。`權威狀態`：`partner_invites` 該使用者恰有一列可用的邀請碼，代碼相同。 |
| `"{使用者}" 沒有可用的配對邀請碼` | `使用者`：字串。 | 不支援 | 無 | `必查`：`再讀確認`：`GET /partner` 的 `invite` 為 null。`權威狀態`：`partner_invites` 該使用者沒有可用的列。 |
| `"{使用者}" 正和 "{對象}" 互相查看帳本` | `使用者`、`對象`：字串。 | 不支援 | 無 | `必查`：`再讀確認`：使用者的 `GET /partner` 中 `partner.email` 是對象的 email、`partner.ledgerId` 是對象的帳本、`invite` 為 null。`權威狀態`：`partner_pairs` 恰有一列兩人且 `unpaired_at` 為 null 的配對；兩人都沒有其他未解除的配對。 |
| `"{使用者}" 沒有互相查看的對象` | `使用者`：字串。 | 不支援 | 無 | `必查`：`再讀確認`：`GET /partner` 的 `partner` 為 null。`權威狀態`：`partner_pairs` 沒有包含該使用者且 `unpaired_at` 為 null 的列。 |
| `"{使用者}" 查看 "{擁有者}" 的 "{畫面}" 被拒絕，錯誤是 "{錯誤}"` | 同 When 的查看句型，加 `錯誤`：字串。 | 不支援 | 無 | `必查`：`呈現結果`：送出同 When 的查看請求，回應為 ErrorResponse，`message` 為錯誤原文、`code` 對應 ErrorCode 表。`不該發生`：回應不含擁有者任何交易的項目、金額或識別。 |
| `看到的內容與 "{擁有者}" 自己看到的 "{畫面}" 相同` | `擁有者`、`畫面`：字串。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse` 為 200。`再讀確認`：以擁有者 session、不帶 `ledgerId` 呼叫同一端點與同一查詢字串，兩份回應本體逐欄相同（`GET /settings` 也相同，包含記帳預設值）。`不該發生`：回應不含查看者自己任何交易的項目或識別。 |
| `看到的內容與 "{擁有者}" 自己看到的 "{項目}" 明細相同` | `擁有者`、`項目`：字串。 | 不支援 | 無 | `必查`：同上，比較對象為擁有者 `GET /transactions/{id}` 的回應（含 `version`）。 |
| `看到的紀錄只有 {項目清單}` | `項目清單`：以「、」分隔、各自加引號的收支項目。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse` 為 200，`items` 恰為這些項目的收支（不比順序），沒有 `recordType = debt` 的列，`counts.debt` 為 0。`再讀確認`：擁有者自己的 `GET /records` 仍列出往來款（查看者看不到不代表資料不見）。 |
| `回應中不含往來對象 "{對象}"` | `對象`：字串。 | 不支援 | 無 | `必查`：`不該發生`：`world.lastResponse` 的內容不含該對象名稱，也不含擁有者任何往來的識別。 |
| `看到的總覽待收回與待歸還都是 0，也沒有到期的往來` | 無 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse` 為 200，`debtSummary.receivableTotal`、`debtSummary.payableTotal` 為 0，`actionItems.dueDebts` 為空陣列。 |
| `看到的總覽收支與 "{擁有者}" 自己看到的相同` | `擁有者`：字串。 | 不支援 | 無 | `必查`：`再讀確認`：擁有者自己的 `GET /overview` 中 `totals`、`budget`、`recentTransactions`、`actionItems.fixedPeriods`、`actionItems.installmentPeriods` 與 `world.lastResponse` 相同。 |
| `搜尋結果只有 "{項目}"` | `項目`：字串。 | 不支援 | 無 | `必查`：`呈現結果`：`world.lastResponse` 為 200，紀錄列表恰有一筆，項目為該值、識別為 `world.transactions[項目].id`。 |
| `"{甲}" 和 "{乙}" 的帳本內容都與操作前相同` | `甲`、`乙`：字串。 | 不支援 | 無 | `必查`：`權威狀態`：對兩人的帳本各取一次快照，分別與 `world.beforeSnapshots[甲]`、`world.beforeSnapshots[乙]` 逐表比對，列數、欄位值與 `version` 都相同；排除範圍同共用的「帳本內容與操作前相同」。`不該發生`：任何一本帳本都沒有新增、修改或刪除帳務列。 |
| `"{使用者}" 的帳上有 "{項目}"` | `使用者`、`項目`：字串。 | 不支援 | 無 | `必查`：`權威狀態`：`transactions` 中該使用者帳本、該項目且未刪除的列恰有 1 筆。`再讀確認`：使用者自己的 `GET /records?q=` 找得到。 |
| `"{使用者}" 的帳上沒有 "{項目}"` | `使用者`、`項目`：字串。 | 不支援 | 無 | `必查`：`權威狀態`：`transactions` 中該使用者帳本沒有該項目。 |
