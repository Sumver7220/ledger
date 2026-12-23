<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# SC 捷徑：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| SC-B01 | 捷徑的選單列出未封存的支出分類與付款來源，以及記帳預設值 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B02 | 選單依收入、支出分別提供兩層分類：先選大類，有子類別時再選子類別或只記大類 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B03 | 手動記帳記下品項、商家、日期與子類別，回覆收支、金額與分類 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B04 | 沒有填商家與日期時，沒有商家、記帳日期為今天 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B05 | 捷徑可以記收入，收入不記付款來源與付款方式 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B06 | 收入只能用收入分類 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B07 | Apple Pay 的金額文字換成整數元，商家同時記為項目與商家，卡片對應名稱相近的付款來源 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B08 | 沒有指定分類時，沿用同一商家最近一筆支出的分類 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B09 | 第一次遇到的商家用記帳預設分類 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B10 | 卡片對應不到付款來源時記成信用卡、不指定付款來源，並提醒到網站補上 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B11 | 外幣消費不記帳，提醒到網站手動記 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B12 | 金額不是整數元時被拒絕 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B13 | 選單讀到之後才封存的分類不能用來記帳 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B14 | 撤銷後的設定碼不能再記帳 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B15 | 設定碼只能記帳，不能讀帳本內容 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 1 | 0 |
| SC-B16 | 同一來源事件重送時回覆前次結果，不重複記帳 | [捷徑記帳.feature](../truth/features/backend/捷徑/捷徑記帳.feature) | 4 | 0 |
