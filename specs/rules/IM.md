<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# IM 資料匯入與備份：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| IM-B01 | 上傳原型備份後列出各類筆數、金額與無法辨識的內容 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B02 | 確認前上傳與預覽不改變帳本 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B03 | 未選擇共用預算的套用月份不能確認匯入 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B04 | 未確認固定與分期的進度不能確認匯入 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B05 | 匯入選擇會被記錄供確認時使用 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B06 | 已結束的匯入作業不能再修改選擇 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B07 | 確認後寫入全部收支 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B08 | 確認後共用預算只寫入選定的月份 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B09 | 確認後分期依確認的進度標記已處理，不自動產生過去的支出 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B10 | 完成後產出差異報告並保留原始備份 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B11 | 同一批原型資料只能匯入一次 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B12 | 再次上傳已匯入過的原型備份時預覽標示已匯入 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B13 | 確認時任一部分寫入失敗則整批不寫入 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B14 | 已結束的匯入作業不能再確認 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B15 | 選擇不匯入的固定支出與分期不需要月份，也不會建立計畫 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B16 | 同一來源事件重送確認匯入時回覆前次結果，不重複寫入 | [原型資料接續.feature](../truth/features/backend/資料匯入與備份/原型資料接續.feature) | 1 | 0 |
| IM-B17 | 內容損壞的備份被拒絕且帳本不變 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B18 | 驗證失敗的匯入作業標示為已拒絕 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B19 | 取消匯入後作業已取消且帳本不變 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B20 | 已結束的匯入作業不能取消 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B21 | 匯出的完整備份包含帳本內所有帳務資料 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B22 | 還原預覽提示將被取代的現有資料且帳本不變 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B23 | 確認還原後帳本整本被備份內容取代 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B24 | 完整備份還原後產出備份與還原結果的差異報告 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B25 | 查看不存在的匯入作業被拒絕 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-B26 | 備份與還原保留收支的商家 | [完整備份匯出與還原.feature](../truth/features/backend/資料匯入與備份/完整備份匯出與還原.feature) | 1 | 0 |
| IM-F01 | 原型備份上傳後預覽各類數量與無法辨識的內容 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F02 | 尚未選擇預算套用月份就確認時顯示錯誤 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F03 | 完成匯入後顯示差異報告 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F04 | 差異報告列出無法辨識的內容並說明已保留原始備份 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F05 | 原型資料接續只讀取上傳的檔案，不改動原型頁面的資料 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F06 | 上傳損壞的備份時顯示錯誤且帳本不變 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F07 | 預覽時取消會回到設定 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F08 | 預覽時取消不改變帳本 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F09 | 完整備份預覽醒目提示將被取代的資料 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F10 | 完整備份預覽的確認按鈕明示會取代帳本 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F11 | 匯出完整備份會下載一份可還原的備份檔 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F12 | 可以選擇不匯入固定支出或分期 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F13 | 取代整本帳本前要再確認一次 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F14 | 確認後整本帳本被備份取代，並顯示差異報告 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
| IM-F15 | 確認還原的回應遺失時重按不會出錯 | [資料匯入頁.feature](../truth/features/frontend/資料匯入與備份/資料匯入頁.feature) | 1 | 0 |
