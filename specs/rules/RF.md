<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# RF 退款：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| RF-B01 | 退款在退款月份依原分類抵減，原消費月份的支出不變 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B02 | 原消費保留當時金額並累計已退款 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B03 | 退款超過當月消費時照實保存為負的淨額並標示 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B04 | 退款不計入任何收入 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B05 | 累計退款不得超過可退款金額 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B06 | 可退款金額內可以分次退款 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B07 | 只能對支出退款 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B08 | 他人代付的消費暫不支援退款 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B09 | 修改退款後抵減依新金額重算 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B10 | 修改後的累計退款不得超過可退款金額 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B11 | 修改不存在的退款被拒絕 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B12 | 刪除退款後抵減撤回且累計已退款減少 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B13 | 刪除不存在的退款被拒絕 | [一般支出退款.feature](../truth/features/backend/退款/一般支出退款.feature) | 1 | 0 |
| RF-B14 | 分給自己的退款在退款月份抵減個人支出，原消費月份不變 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B15 | 分給對象的退款先抵減該對象代墊的剩餘 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B16 | 分給對象超過其剩餘的部分轉為小安對該對象的退款應退還 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B17 | 代墊付款退款後付款合計不變並累計已退款 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B18 | 對象已還清時分給他的退款全部轉為退款應退還 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B19 | 退款全部分給對象時個人支出不變 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B20 | 退款分配合計必須等於退款金額 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B21 | 分給自己或對象的累計退款不得超過其分攤額 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B22 | 代墊付款的累計退款不得超過付款合計 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B23 | 修改代墊退款後抵減與退款應退還依新分配重算 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B24 | 修改退款不得使已有結清的退款應退還小於已結清金額 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B25 | 刪除代墊退款後退款抵減撤回且退款應退還移除 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-B26 | 已有結清的退款應退還所屬的退款不可刪除 | [代墊付款退款分配.feature](../truth/features/backend/退款/代墊付款退款分配.feature) | 1 | 0 |
| RF-F01 | 代墊付款的退款分配超過對象剩餘時預告將新增退款應退還 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
| RF-F02 | 退款分配合計不等於退款金額時面板顯示錯誤且不記錄 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
| RF-F03 | 記下退款後明細顯示原金額與累計已退款 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
| RF-F04 | 超過可退款金額時面板顯示錯誤且不記錄 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
| RF-F05 | 退款的回應遺失時重按儲存不會重複抵減 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
| RF-F06 | 明細頁可以修改已記下的退款 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
| RF-F07 | 刪除退款前先說明支出會加回多少 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
| RF-F08 | 確認刪除退款後累計已退款跟著減少 | [退款面板.feature](../truth/features/frontend/退款/退款面板.feature) | 1 | 0 |
