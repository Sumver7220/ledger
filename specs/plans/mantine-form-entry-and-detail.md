# 記一筆與交易明細改用 @mantine/form

狀態：已實作（2026-11-23）。記一筆的部分後來改版，見 [2026-12-24-entry-form](../changes/2026-12-24-entry-form.md)。

## 範圍

| 表單 | 檔案 | 現況 |
|---|---|---|
| 記一筆（支出、收入、借款、代墊） | `src/features/transactions/ui/mobile-sheets.tsx` 的 `EntrySheet` | `FormData` 讀值；金額錯誤自製；項目、對象靠瀏覽器 `required` |
| 對象欄位 | `src/features/debts/ui/counterparty-field.tsx` | 自己管文字，用兩個隱藏欄位把結果交給 `FormData`；**只有記一筆在用** |
| 修改明細（項目、商家、金額、日期、分類、付款、備註） | `src/features/transactions/ui/detail/transaction-detail.tsx` | `draft` 狀態；每次修改都寫入 sessionStorage |
| 修改分攤 | 同上 | `selfShare`、`shareAmounts` 狀態 |
| 記退款／修改退款 | 同上 | `refundAmount`、`refundSelfAmount`、`refundShares` 狀態 |

已換完的 13 個表單使用的做法（`useLedgerForm`、`numberFieldProps`）沿用到這裡。

## 必須維持不變的行為

每一項都列出目前守住它的測試；改寫後這些測試要原封不動通過。

1. **金額規則（F01）**：保留輸入原文、不夾值；失焦只檢查已填的值；有錯誤時每次修改重新檢查；送出時全部標示並聚焦第一個錯誤欄位；錯誤文案不變。
   `tests/verification/amount-validation.spec.ts`、`adjacent-amounts.spec.ts`、`form-danger-readability.spec.ts`
2. **記一筆的草稿**：Esc 或點背景時，有輸入就保留草稿，再開時還在；按「取消」才清空。類型、代墊方式、借款方向在草稿期間維持原樣。
   `導覽與版面/手機導覽與記帳表單.feature`
3. **防重複送出**：送出內容沒變就沿用同一把 idempotency key，回應遺失後重按不會多記一筆。
   `導覽與版面`（回應遺失情境）、`收支/記帳表單.feature`
4. **預設值**：沒選過分類、付款來源、付款方式時，用記帳預設值；手動選過付款方式後，換來源不覆蓋；換收入／支出時分類各自記住。
   `收支/記帳表單.feature`（只填必填欄位時以預設值帶入）
5. **對象**：輸入名稱完全符合現有對象時，記到現有的人，並提示「會記到現有的…」；可切換成「是另一位同名的人」；讀不到現有對象時新增。
   `往來/往來款頁.feature`（兩位小明、另一位也叫小明的人）
6. **代墊分攤**：可新增分攤列；「還差／超出」提示跟著金額即時更新。
7. **交易明細的草稿**：每次修改都存進這個分頁的 sessionStorage；重新整理後恢復並提示；版本已更新時提示核對；裝置無法暫存時警告。只送出有變更的欄位。有未存修改時，離開頁面要先確認。
   `收支/明細返回.feature`、`tests/verification/detail-return.spec.ts`
8. **退款**：新增退款從空白開始；代墊退款的分配超過對方尚欠時，即時預覽「將新增退款應退還…」。
9. **伺服器錯誤**：各自留在原本的位置（表單底部或區塊底部的 alert），409／連線失敗時的「重新載入」「重試」按鈕不變。

## 會改變的地方（請確認）

1. **項目、對象的必填提示**：目前是瀏覽器跳出的小泡泡，改成欄位下方的「請輸入項目。」「請輸入對象。」，並聚焦該欄位。表單加上 `noValidate`，跟已換完的表單一致。交易明細的「項目」同樣處理。
2. **聚焦順序**：送出失敗時一律聚焦畫面上第一個錯誤欄位。目前金額欄位已經是這樣，項目和對象原本由瀏覽器處理，順序可能不同。

除此之外，畫面與文案不改。

## 作法

### 對象欄位改成受控元件

- 欄位值改為 `{ text: string; separate: boolean }`，由表單提供 `value`／`onChange`／`error`。
- 送出時用新的 `counterpartyFromValue(items, value)` 算出 `{ counterpartyId }` 或 `{ newName }`，取代 `counterpartyFromForm(FormData)` 和兩個隱藏欄位。判斷規則（完全相符才算現有的人、同名可另建）原樣搬過去，並補單元測試。

### 記一筆

- `useLedgerForm`（uncontrolled）。代墊分攤改成表單的陣列欄位 `shares: [{ counterparty, amount }]`，「新增對象」用 `insertListItem`。
- 「有沒有輸入」改用 `form.getValues()` 判斷，不再讀 `FormData`。
- 預設值維持「使用者的選擇」和「預設值」分開存：表單欄位存使用者的選擇（沒選過是 `undefined`），畫面上的值照舊由預設值補上。這樣設定載入較慢時，也不會把預設值誤當成使用者選的。
- 「還差／超出」提示改用 `form.useWatchValue` 監看金額。

### 交易明細

- 三個表單改用 **controlled** 模式：「有沒有未存修改」和 sessionStorage 草稿每次輸入都要更新，uncontrolled 模式不會因輸入而重新 render。
- 恢復草稿時用 `form.setValues`；「只送出有變更的欄位」沿用現有的 `detailsChanges`。
- 三個表單拆成同檔案裡的三個子元件，忙碌狀態、交易資料、草稿存取仍由頁面負責。

## 驗證

1. 前端 E2E：`導覽與版面`、`收支`、`往來`、`總覽與查詢`、`互相查看`，最後跑完整前端套件。
2. Verification：`amount-validation`、`adjacent-amounts`、`detail-return`、`form-danger-readability`。
3. 單元測試：`counterpartyFromValue`。
4. 瀏覽器實際操作：逐項走過上面「必須維持不變的行為」，包括手機寬度。

## 提交

兩個 commit：對象欄位＋記一筆；交易明細。
