<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# OV 總覽與查詢：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| OV-B01 | 刪除連到某期的支出前列出該期會回到待處理 | [修改影響查詢.feature](../truth/features/backend/總覽與查詢/修改影響查詢.feature) | 1 | 0 |
| OV-B02 | 刪除由帳單列補記的支出前列出該列會回到待處理 | [修改影響查詢.feature](../truth/features/backend/總覽與查詢/修改影響查詢.feature) | 1 | 0 |
| OV-B03 | 有退款的原消費刪除影響標示會被阻止與原因 | [修改影響查詢.feature](../truth/features/backend/總覽與查詢/修改影響查詢.feature) | 1 | 0 |
| OV-B04 | 影響列出受影響的退款 | [修改影響查詢.feature](../truth/features/backend/總覽與查詢/修改影響查詢.feature) | 1 | 0 |
| OV-B05 | 查看不存在目標的影響被拒絕 | [修改影響查詢.feature](../truth/features/backend/總覽與查詢/修改影響查詢.feature) | 1 | 0 |
| OV-B06 | 月份比較標明統計範圍並列出各月支出、收入與最高支出分類 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B07 | 往來本金不出現在分析的任何支出或收入數字中 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B08 | 分析依月份與分類列出退款影響 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B09 | 封存分類的歷史支出仍計入原分類 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B10 | 分析列出分類與付款來源分布 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B11 | 統計範圍不正確時被拒絕 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B12 | 子類別的支出在分析中併入所屬大類 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B13 | 單月花費去向的整月淨額與總覽、既有分析同月支出一致 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 2 | 0 |
| OV-B14 | 商家依去除前後空白、不分大小寫的名稱分組，空商家歸入未填商家且不與真實名稱撞鍵 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B15 | 項目依去除前後空白、不分大小寫的記帳名稱分組，不做相似字合併 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B16 | 分類列只加總頂層一次，子類與大類未細分是父層的互斥拆解 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B17 | 整月去向包含今天之後的已記帳資料，同期比較另依日期範圍獨立計算 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 2 | 0 |
| OV-B18 | 今天之後的退款計入整月去向，但不計入同期比較的本期 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B19 | 自己分攤為 0 的退款仍是該組本月的退款事件，計入退款筆數、本月有紀錄與下鑽 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B20 | 本月比上月同期，已過完的月份比上月整月；上月沒有同日時取上月最後一天 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 4 | 0 |
| OV-B21 | 上期淨額為 0、為負與沒有紀錄分開表示，都不提供百分比；只有上期才有的分組仍列在後段 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 2 | 0 |
| OV-B22 | 已過完月份的增減百分比與既有分析同月一致，半值依同一規則取整 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B23 | 頂層有負淨額分組或整月淨額不為正時，該模式不提供占比 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B24 | 可只取分類彙總；參數不正確時被拒絕 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 2 | 0 |
| OV-B25 | 花費去向不含其他帳本的資料 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B26 | 既有分析回應標示伺服器的今天，供趨勢判斷月份是否結束 | [分析.feature](../truth/features/backend/總覽與查詢/分析.feature) | 1 | 0 |
| OV-B27 | 列表包含該月的收支與往來，合計只計收支 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B28 | 組合篩選只列出同時符合所有條件的紀錄 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B29 | 沒有符合條件的紀錄時回傳無結果 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B30 | 由總覽帶入的月份與類型條件列出對應紀錄 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B31 | 日期區間起日晚於迄日時被拒絕 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B32 | 使用者只能搜尋到自己帳本的紀錄 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B33 | 篩選大類時一併列出它底下子類別的紀錄 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B34 | 關鍵字也比對商家 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B35 | 依資料來源篩選只列出該來源記下的紀錄 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 2 | 0 |
| OV-B36 | 搜尋結果分項列出消費、收入、退款與往來筆數，總筆數為四項之和 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B37 | 商家條件去除前後空白、不分大小寫精確比對，不做模糊比對 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 6 | 0 |
| OV-B38 | 商家名稱中的 %、_、&、+ 按字面比對 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B39 | 未填商家條件包含 null、空字串、全為空白的商家，以及代墊付款與他人代付；真實名稱 none／missing 不屬於此組 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 2 | 0 |
| OV-B40 | 項目條件去除前後空白、不分大小寫精確比對，不做相似字合併 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 2 | 0 |
| OV-B41 | 分類範圍可只含直接記在大類上的紀錄 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 2 | 0 |
| OV-B42 | 精確條件套用在退款的原消費上，跨月退款與自己分攤為 0 的退款都列入退款筆數 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 2 | 0 |
| OV-B43 | 精確條件的每日收支只計符合條件的紀錄，跨月退款計在退款日 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 4 | 0 |
| OV-B44 | 精確條件超過一頁時逐頁讀完不重複、不遺漏，且游標不能換條件沿用 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B45 | 精確條件格式不正確或互相衝突時被拒絕 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B46 | 精確條件只搜尋自己帳本的紀錄 | [所有紀錄搜尋.feature](../truth/features/backend/總覽與查詢/所有紀錄搜尋.feature) | 1 | 0 |
| OV-B47 | 合計依退款日期計入退款，與同月份總覽同口徑 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B48 | 原消費月份的合計不扣之後月份的退款 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B49 | 退款日期落在查詢範圍內的退款列為一筆退款紀錄，並連到原消費 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B50 | 原消費月份不列出之後月份的退款 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B51 | 退款紀錄依原消費的分類套用篩選 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B52 | 篩選後的合計只扣原消費符合條件的退款 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B53 | 類型為收入時不列出退款 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B54 | 以月份查詢時回傳該月每日收支，與合計同口徑且不計往來本金 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B55 | 每日收支依篩選條件計算，退款看原消費的條件 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B56 | 以日期區間查詢時不回傳每日收支 | [所有紀錄的退款與每日收支.feature](../truth/features/backend/總覽與查詢/所有紀錄的退款與每日收支.feature) | 1 | 0 |
| OV-B57 | 總覽依所選月份回傳支出、收入與淨收支 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B58 | 總覽與分析對同一月份使用同一統計口徑 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B59 | 待收回與待歸還是截至今天的未結清金額，不隨所選月份改變 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B60 | 預算剩餘依所選月份的總支出預算與本月支出計算 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B61 | 所選月份未設定總支出預算時不回傳預算剩餘 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B62 | 需要處理事項列出近期待處理的固定扣款 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B63 | 需要處理事項包含已過期仍待處理的固定扣款 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B64 | 總覽回傳所選月份仍待入帳的固定與分期合計，且不計入支出 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B65 | 需要處理事項列出分期待處理期、待確認帳單列與即將到期的往來 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B66 | 退款超過當月消費時總覽提示並回傳淨額 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B67 | 總覽回傳最近交易 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B68 | 總覽的本月支出摘要帶出對應的所有紀錄條件 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B69 | 同一帳號在不同裝置登入讀到相同的總覽 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B70 | 查詢月份格式不正確被拒絕 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-B71 | 總覽的本月支出與單月花費去向的整月淨額相同 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 2 | 0 |
| OV-B72 | 總覽回傳所選月份的每月固定要付，與固定與分期看板相同 | [本月總覽.feature](../truth/features/backend/總覽與查詢/本月總覽.feature) | 1 | 0 |
| OV-F01 | 從列表切到月曆時顯示所選月份的月曆 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F02 | 重新整理後仍停在月曆 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F03 | 日期格顯示當天的支出與收入，往來本金不計入 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F04 | 支出前加負號，一萬以上的金額以千為單位寫成 k | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F05 | 當天退款多於消費時，日期格以收入色顯示退款超出的金額 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F06 | 日期格的可存取名稱包含日期與金額 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F07 | 從全部月份切到月曆時改看本月 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F08 | 從自訂期間切到月曆時改看期間開始的月份 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F09 | 月曆檢視不能清除月份 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F10 | 看本月時預設選取今天 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F11 | 看其他月份時預設選取該月一日 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F12 | 點日期列出當天的收支、往來與退款 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F13 | 退款列連到原消費的明細 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F14 | 沒有紀錄的日期顯示空狀態與記一筆 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F15 | 從空日期記一筆時，記帳表單預先填入該日期 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F16 | 有紀錄的日期也能直接在這天記一筆，記帳表單預先填入該日期 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F17 | 當天明細的收支列也寫成「商家・項目」 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F18 | 篩選條件套用到日期格，退款看原消費的條件 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F19 | 寬螢幕時當天明細在月曆右側 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F20 | 窄螢幕時當天明細在月曆下方 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F21 | 窄螢幕時月曆不水平捲動，日期格金額完整顯示 | [所有紀錄月曆.feature](../truth/features/frontend/總覽與查詢/所有紀錄月曆.feature) | 1 | 0 |
| OV-F22 | 所有紀錄同時列出收支與往來 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F23 | 所有紀錄的合計列只計收支，不計往來本金 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F24 | 組合篩選後只列出同時符合條件的紀錄 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F25 | 組合篩選後合計列只計符合條件的收支 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F26 | 沒有符合條件的紀錄時顯示無結果並提供清除條件 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F27 | 重新整理後保留已套用的篩選條件 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F28 | 已套用的條件以可移除的標籤顯示 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F29 | 趨勢以統計範圍為標題，口徑收進支出說明 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F30 | 趨勢摘要只列範圍支出、每月平均、收入與結餘 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F31 | 各月明細列出各月支出、收入與結餘 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F32 | 手機的各月明細預設收合，點開才顯示 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F33 | 分析頁的數字與總覽一致 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F34 | 無參數進入分析頁為本月單月去向，載入後網址補上明確月份 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F35 | 切到趨勢時預設顯示最近 6 個月，不停在固定的舊月份 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F36 | 跨年的統計範圍寫出兩邊的年份 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F37 | 起始月份晚於結束月份時說明範圍不正確 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F38 | 分析載入失敗時不留下舊範圍的數字 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F39 | 範圍用 3／6／12 個月三個標籤切換，自訂起訖月份收在「自訂」裡 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F40 | 長條圖用鍵盤也能讀到每月支出；沒加上收入時提示只有支出 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F41 | 支出結構依金額由大到小列出分類與比例 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F42 | 付款方式用中文名稱顯示 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F43 | 點分類進入所有紀錄時帶入相同的範圍與分類 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F44 | 所有紀錄可以依分類篩選 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F45 | 趨勢不另列退款影響，各月支出已扣退款 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F46 | 移除月份條件後重新整理仍列出全部月份 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F47 | 所有紀錄依日期由新到舊排列，跨月份時以月份分段 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 2 | 0 |
| OV-F48 | 每天一個日期標題；以月份查看時，標題旁顯示當日支出與收入合計 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 2 | 0 |
| OV-F49 | 所有紀錄的列金額前面加 $；支出不加負號、用支出色，收入加「+」 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F50 | 所有紀錄以序號區分同名的對象 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F51 | 從頂列搜尋直接列出所有月份中符合的紀錄 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F52 | 搜尋也比對備註、付款來源名稱與金額 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 3 | 0 |
| OV-F53 | 月份比較預設只畫支出，需要時再加上收入 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F54 | 有商家的收支列，標題寫成「商家・項目」 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 3 | 0 |
| OV-F55 | 舊的起訖月份連結開啟趨勢模式 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F56 | 單月去向的月份、彙總依據與排序寫入網址，重新整理後相同 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F57 | 桌機預設前 8 列、手機前 5 列，可展開全部並收合，摘要合計不變 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 4 | 0 |
| OV-F58 | 從商家列下鑽到所有紀錄，經明細往返後可回到原分析畫面 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 3 | 0 |
| OV-F59 | 單月摘要只有已記帳支出與一個比較標籤 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 3 | 0 |
| OV-F60 | 花在哪裡每列顯示金額、占比與同期差額 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F61 | 只有支出結果有退款時才補充消費與退款分項筆數 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F62 | 趨勢不與上月比較，尚未結束的月份在長條上標示 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F63 | 單月去向的空月份、只有退款與上期無紀錄各有明確呈現 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 3 | 0 |
| OV-F64 | 單月去向載入失敗時不留下舊數字，切月時延遲回來的舊回應不覆蓋新月份 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 2 | 0 |
| OV-F65 | 呈現選項不正確時自動改回預設；月份或期間不正確時提示並提供重設 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 3 | 0 |
| OV-F66 | 主導覽「分析」重新開始為本月單月去向 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F67 | 單月去向的本月以伺服器日期為準，不用瀏覽器時間 | [所有紀錄與分析頁.feature](../truth/features/frontend/總覽與查詢/所有紀錄與分析頁.feature) | 1 | 0 |
| OV-F68 | 退款月份的列表列出退款 | [所有紀錄退款列.feature](../truth/features/frontend/總覽與查詢/所有紀錄退款列.feature) | 1 | 0 |
| OV-F69 | 合計列依退款日期扣除退款 | [所有紀錄退款列.feature](../truth/features/frontend/總覽與查詢/所有紀錄退款列.feature) | 1 | 0 |
| OV-F70 | 原消費月份的合計列不扣之後月份的退款 | [所有紀錄退款列.feature](../truth/features/frontend/總覽與查詢/所有紀錄退款列.feature) | 1 | 0 |
| OV-F71 | 原消費列保留已退款說明 | [所有紀錄退款列.feature](../truth/features/frontend/總覽與查詢/所有紀錄退款列.feature) | 1 | 0 |
| OV-F72 | 列表中捷徑記下的交易有「捷徑」標記，網站記的沒有 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 1 | 0 |
| OV-F73 | 明細頁顯示來源與記下時間 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 2 | 0 |
| OV-F74 | Apple Pay 自動記下的交易同樣顯示為 iPhone 捷徑 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 1 | 0 |
| OV-F75 | 修改捷徑記下的交易後來源不變 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 1 | 0 |
| OV-F76 | 篩選來源 iPhone 捷徑只列出捷徑記下的紀錄，合計也只算這些 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 1 | 0 |
| OV-F77 | 篩選來源網站時不列出捷徑記下的紀錄 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 1 | 0 |
| OV-F78 | 退款依原交易的來源歸類，並在畫面上說明 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 1 | 0 |
| OV-F79 | 重新整理後保留來源條件 | [捷徑交易來源.feature](../truth/features/frontend/總覽與查詢/捷徑交易來源.feature) | 1 | 0 |
| OV-F80 | 總覽顯示所選月份的已花、收入與結餘 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F81 | 結餘的說明收在 ⓘ 裡，打開後註明不是銀行餘額或可動用資金 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F82 | 切換到非本月時總覽明確標示目前查看的月份 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F83 | 點選已花會進入已帶入所選月份與支出條件的所有紀錄 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F84 | 從總覽帶入條件後所有紀錄列出對應紀錄與合計 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F85 | 待處理事項顯示近期固定扣款 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F86 | 還能花依當月總支出預算顯示 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F87 | 退款超過當月消費時總覽提示並顯示淨額 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F88 | 在另一台裝置登入同一帳號看到相同的總覽 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F89 | 待處理區塊包含已逾期的期，並標示逾期天數 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F90 | 待處理每列只寫最需要的資訊：名稱、到期狀態、金額與「記下」 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F91 | 在總覽按「記下」確認實付金額後就地入帳 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F92 | 切換月份載入失敗時不顯示其他月份的數字，並可重試 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F93 | 還能花旁顯示本月每月固定要付與還要付，可前往固定與分期 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 3 | 0 |
| OV-F94 | 從其他月份點導覽的本月總覽會回到本月 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F95 | 在同一位置連按上一個月不會落空 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F96 | 總支出預算 0 時有支出就顯示超支 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F97 | 總支出預算 0 且沒有支出時還能花為 0 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F98 | 本月有預算時，總覽顯示接下來每天大約可花多少 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 4 | 0 |
| OV-F99 | 最近的紀錄有商家時，標題寫成「商家・項目」 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 1 | 0 |
| OV-F100 | 總覽的花在哪裡列出所選月份前三個大類，並可前往花費分析 | [總覽頁.feature](../truth/features/frontend/總覽與查詢/總覽頁.feature) | 6 | 0 |
