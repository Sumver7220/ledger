<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# LN 往來：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| LN-B01 | 借給別人增加待收回 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B02 | 借給別人不影響個人收支與預算 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B03 | 向別人借增加待歸還 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B04 | 向別人借不算收入也不自動產生消費 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B05 | 新增同名對象時建立獨立對象且往來不合併 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B06 | 借還款必須指定對象與方向 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B07 | 往來原始金額必須大於 0 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B08 | 修改往來原始金額後剩餘依結清重算 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B09 | 往來原始金額不可改小於已結清金額 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B10 | 由付款產生的往來只能從原付款修改 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B11 | 刪除沒有結清的往來後待收回重算 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B12 | 已有結清紀錄的往來不可刪除 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B13 | 由付款產生的往來只能從原付款刪除 | [借出與借入.feature](../truth/features/backend/往來/借出與借入.feature) | 1 | 0 |
| LN-B14 | 往來款列出每筆往來的對象、方向、原始金額、已結清、退款抵減、剩餘、日期與狀態 | [往來款查詢.feature](../truth/features/backend/往來/往來款查詢.feature) | 1 | 0 |
| LN-B15 | 往來款可依狀態篩選 | [往來款查詢.feature](../truth/features/backend/往來/往來款查詢.feature) | 1 | 0 |
| LN-B16 | 往來明細列出結清歷史與剩餘 | [往來款查詢.feature](../truth/features/backend/往來/往來款查詢.feature) | 1 | 0 |
| LN-B17 | 由付款產生的往來明細連回原付款 | [往來款查詢.feature](../truth/features/backend/往來/往來款查詢.feature) | 1 | 0 |
| LN-B18 | 查看不存在的往來被拒絕 | [往來款查詢.feature](../truth/features/backend/往來/往來款查詢.feature) | 1 | 0 |
| LN-B19 | 收回款項減少剩餘並保留跨月結清歷史 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B20 | 歸還款項減少待歸還 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B21 | 結清不影響任何月份的個人收支與預算 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B22 | 代墊往來部分收回後個人支出與付款合計不變 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B23 | 代墊往來部分收回只減少該對象的剩餘 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B24 | 剩餘為 0 時往來標示為已結清 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B25 | 歸還他人代付後個人消費仍只計一次 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B26 | 結清金額不得超過剩餘金額 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B27 | 結清必須指定單一往來 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B28 | 修改結清金額後剩餘重算 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B29 | 修改後的結清金額不得超過剩餘加原結清金額 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B30 | 修改不存在的結清紀錄被拒絕 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B31 | 刪除結清紀錄後剩餘重算 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-B32 | 刪除不存在的結清紀錄被拒絕 | [部分結清.feature](../truth/features/backend/往來/部分結清.feature) | 1 | 0 |
| LN-F01 | 往來款頁分列每筆往來的對象、方向、原始金額、已結清與剩餘 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F02 | 往來款頁的合計卡顯示截至目前的待收回與待歸還 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F03 | 同名對象分開顯示並以序號區分 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F04 | 結清金額超過剩餘時面板顯示含剩餘金額的錯誤且不記錄 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F05 | 結清被拒絕後面板保留使用者的輸入 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F06 | 由付款產生的往來明細可跳回原付款 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F07 | 由付款產生的往來明細不提供直接修改與刪除 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F08 | 往來明細顯示結清歷史 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F09 | 往來明細顯示原始金額、已結清、退款抵減與剩餘 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F10 | 有結清紀錄的往來刪除時確認面板阻擋並說明原因 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F11 | 結清的回應遺失時重按儲存不會重複扣減 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F12 | 向別人借的往來提供歸還款項，不是收回款項 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F13 | 結清可以選擇實際收到錢的日期 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F14 | 明細頁可以修改手動往來的金額，剩餘跟著重算 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F15 | 明細頁可以修改結清紀錄，剩餘跟著重算 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F16 | 刪除結清紀錄要先確認，刪除後金額加回剩餘 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F17 | 沒有結清紀錄的往來可以從明細頁刪除 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F18 | 再借給同一個人時記到現有對象 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F19 | 可以明確新增另一位同名的對象 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F20 | 往來款載入失敗時不顯示成沒有往來 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
| LN-F21 | 已結清的往來收在最後，需要時才展開 | [往來款頁.feature](../truth/features/frontend/往來/往來款頁.feature) | 1 | 0 |
