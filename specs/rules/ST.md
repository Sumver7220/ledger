<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# ST 設定：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| ST-B01 | 新增分類後可供同類型的紀錄選用 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B02 | 新增分類必須有名稱與類型 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B03 | 重新命名分類後既有紀錄仍關聯同一分類並顯示新名稱 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B04 | 重新命名時新名稱不可空白 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B05 | 重新命名不存在的分類被拒絕 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B06 | 封存分類後新增紀錄時不再提供該分類 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B07 | 封存分類後歷史紀錄仍顯示原分類 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B08 | 已封存的分類不能再封存 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B09 | 新增付款來源後可供記帳且不要求期初餘額 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B10 | 新增付款來源必須有名稱 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B11 | 修改付款來源名稱後既有紀錄的關聯不變 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B12 | 修改不存在的付款來源被拒絕 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B13 | 封存預設分類時一併清除預設值 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B14 | 恢復封存的分類後新增紀錄又可以選用 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B15 | 沒有封存的分類不能恢復 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B16 | 恢復封存的付款來源後記帳又可以選用 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B17 | 子類別加在使用中的大類底下 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B18 | 子類別底下不能再加子類別 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B19 | 封存大類時底下的子類別一起封存 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B20 | 大類仍封存時不能恢復子類別 | [分類與付款來源.feature](../truth/features/backend/設定/分類與付款來源.feature) | 1 | 0 |
| ST-B21 | 設定記帳預設值後設定回傳新的預設值 | [記帳預設值與設定查詢.feature](../truth/features/backend/設定/記帳預設值與設定查詢.feature) | 1 | 0 |
| ST-B22 | 已封存的分類或付款來源不能設為預設值 | [記帳預設值與設定查詢.feature](../truth/features/backend/設定/記帳預設值與設定查詢.feature) | 1 | 0 |
| ST-B23 | 查看設定回傳收入與支出分類（含已封存）、付款來源與預設值 | [記帳預設值與設定查詢.feature](../truth/features/backend/設定/記帳預設值與設定查詢.feature) | 1 | 0 |
| ST-B24 | 新增的分類排在同一層的最後面 | [顯示順序.feature](../truth/features/backend/設定/顯示順序.feature) | 1 | 0 |
| ST-B25 | 調整分類順序後，設定與捷徑選單都照新順序，子類別跟著大類走 | [顯示順序.feature](../truth/features/backend/設定/顯示順序.feature) | 1 | 0 |
| ST-B26 | 付款來源與付款方式各自排序 | [顯示順序.feature](../truth/features/backend/設定/顯示順序.feature) | 1 | 0 |
| ST-B27 | 送來的清單和目前的項目對不上時不改順序 | [顯示順序.feature](../truth/features/backend/設定/顯示順序.feature) | 1 | 0 |
| ST-B28 | 第一次使用時建立支出分類「餐飲」、收入分類「薪資」與付款來源「現金」，並把餐飲與現金設為記帳預設值 | [記帳預設值與設定查詢.feature](../truth/features/backend/設定/記帳預設值與設定查詢.feature) | 1 | 0 |
| ST-B29 | 第一次使用時同時送出多個請求，也只建立一本帳本與一份預設資料 | [記帳預設值與設定查詢.feature](../truth/features/backend/設定/記帳預設值與設定查詢.feature) | 1 | 0 |
| ST-F01 | 產生設定碼後只顯示這一次，並列入已連結的捷徑 | [iPhone 捷徑.feature](../truth/features/frontend/設定/iPhone 捷徑.feature) | 1 | 0 |
| ST-F02 | 用設定碼記過帳後顯示最後使用時間 | [iPhone 捷徑.feature](../truth/features/frontend/設定/iPhone 捷徑.feature) | 1 | 0 |
| ST-F03 | 撤銷後原本的設定碼不能再記帳 | [iPhone 捷徑.feature](../truth/features/frontend/設定/iPhone 捷徑.feature) | 1 | 0 |
| ST-F04 | 網站設定了捷徑下載連結時，提供「加入捷徑」 | [iPhone 捷徑.feature](../truth/features/frontend/設定/iPhone 捷徑.feature) | 1 | 0 |
| ST-F05 | 設定記帳預設值後，記帳表單會帶入 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F06 | 清除預設值後不會被自動補回 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F07 | 可以新增支出分類 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F08 | 可以替分類改名 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F09 | 封存分類要先確認，封存後移到已封存 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F10 | 可以新增與封存付款來源 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F11 | 載入失敗時不顯示成沒有資料 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F12 | 不能新增同名的分類 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F13 | 封存的分類可以恢復 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F14 | 已有同名的使用中分類時不能恢復 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F15 | 預設值的清除按鈕有可讀出的名稱 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F16 | 設定總覽的「關於」顯示目前版本，點進去可以看每一版改了什麼 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F17 | 設定總覽把各項目分組，每項顯示目前的摘要 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F18 | 點分類那一列打開編輯面板，可以在大類底下新增子類別 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F19 | 調整順序在面板裡完成，按「完成」後設定頁照新順序 | [設定頁.feature](../truth/features/frontend/設定/設定頁.feature) | 1 | 0 |
| ST-F20 | 可以產生邀請碼與邀請連結 | [邀請.feature](../truth/features/frontend/設定/邀請.feature) | 1 | 0 |
| ST-F21 | 一次只有一組有效邀請，重新產生後舊的失效 | [邀請.feature](../truth/features/frontend/設定/邀請.feature) | 1 | 0 |
| ST-F22 | 作廢後邀請連結不能再用 | [邀請.feature](../truth/features/frontend/設定/邀請.feature) | 1 | 0 |
| ST-F23 | 邀請被用掉後顯示是誰用的 | [邀請.feature](../truth/features/frontend/設定/邀請.feature) | 1 | 0 |
