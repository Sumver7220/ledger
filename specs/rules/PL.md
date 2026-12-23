<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# PL 固定與分期：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| PL-B01 | 建立分期當下不產生支出 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B02 | 接續且不補建時前 N 期標記為已處理且不產生交易 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B03 | 接續且補建時為前 N 期各建立一筆支出並計入各自月份 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B04 | 各期金額合計等於總金額，均分尾差放在最後一期 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B05 | 已處理期數大於 0 時必須選擇是否補建歷史交易 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B06 | 分期總期數必須為正整數 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B07 | 指定的各期金額合計必須等於總金額 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B08 | 已處理期數不可超過總期數 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B09 | 分期當期記下本次後計入當月支出 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B10 | 分期當期入帳後進度更新 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B11 | 記下本次可用不同於預計的實際金額入帳 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B12 | 實際金額不同時差額由最後一期吸收，總金額不變 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B13 | 只改本次調整分期金額時差額由最後一期吸收，總金額不變 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B14 | 調整分期金額後最後一期金額必須大於 0 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B15 | 記下本次的實際金額使最後一期不足時被拒絕 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B16 | 最後一期已入帳時無法吸收差額 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B17 | 同一來源事件重送新增分期時回覆前次結果，不重複補建支出 | [分期計畫.feature](../truth/features/backend/固定與分期/分期計畫.feature) | 1 | 0 |
| PL-B18 | 每月日期超過當月天數時排在當月最後一天 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B19 | 預覽的每月日期必須在 1 到 31 之間 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B20 | 建立固定支出計畫不產生交易 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B21 | 建立的固定支出期日期依月底規則排定 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B22 | 建立固定支出必須填齊必填欄位 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B23 | 固定支出的每月日期必須在 1 到 31 之間 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B24 | 調整未來期數金額時已入帳的支出與期金額不變 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B25 | 固定支出只改本次時其他期金額不變 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B26 | 已入帳的期數不可改金額 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B27 | 暫停計畫後生效月份起的期不再列入需要處理事項 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B28 | 暫停計畫不影響已入帳的期 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B29 | 已結束的計畫不可恢復 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B30 | 刪除計畫後過去入帳的支出保留為一般交易 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B31 | 刪除不存在的計畫被拒絕 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B32 | 固定與分期看板列出本月待處理的期、未來預覽與計畫狀態 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B33 | 同一來源事件重送新增固定支出時回覆前次結果，不產生第二個計畫 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B34 | 同一來源事件內容不同時被拒絕，不新增計畫 | [固定支出計畫.feature](../truth/features/backend/固定與分期/固定支出計畫.feature) | 1 | 0 |
| PL-B35 | 指定日期的固定支出每個日期各是一期，金額都是預計金額，建立時不產生交易 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B36 | 指定日期至少要有一天 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B37 | 同一個日期只能挑一次 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B38 | 扣款方式只能是每月 N 日或指定日期其中一種 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B39 | 之後可以再加日期，加的日期各成為一期待處理 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B40 | 加的日期已經有了時拒絕，計畫不變 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B41 | 還沒記下的日期可以拿掉，那一期跟著消失，不留略過紀錄 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B42 | 已記下或已略過的日期不能拿掉 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B43 | 拿掉最後一個日期時拒絕，要停用請用暫停或結束 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B44 | 日期都過完後計畫仍是啟用，只是沒有待處理的期 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B45 | 每一次記下本次、略過、連結既有交易都和每月 N 日的一期相同 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B46 | 改未來金額時，從指定那一次起還沒記下的都改 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B47 | 當月每一個日期都算進每月固定要付 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B48 | 未來月份只算已經挑好的日期，不會照前幾個月推算 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B49 | 本月待處理列出指定日期的每一次 | [指定日期.feature](../truth/features/backend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-B50 | 每月固定要付是該月每一期的金額合計，記下本次後合計不變，只從還要付移到已付 | [每月固定要付.feature](../truth/features/backend/固定與分期/每月固定要付.feature) | 1 | 0 |
| PL-B51 | 已記下的期以實付金額計算 | [每月固定要付.feature](../truth/features/backend/固定與分期/每月固定要付.feature) | 1 | 0 |
| PL-B52 | 略過的期不算進每月固定要付 | [每月固定要付.feature](../truth/features/backend/固定與分期/每月固定要付.feature) | 1 | 0 |
| PL-B53 | 暫停中與已結束的計畫，還沒記下的期不算；已記下的期照算 | [每月固定要付.feature](../truth/features/backend/固定與分期/每月固定要付.feature) | 2 | 0 |
| PL-B54 | 看板列出所選月份起 6 個月的每月固定要付，分期付完後的第一個月標出付完的分期與少掉的金額 | [每月固定要付.feature](../truth/features/backend/固定與分期/每月固定要付.feature) | 2 | 0 |
| PL-B55 | 每月選多天時，每個月的每一天各是一期，依日期排序 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B56 | 建立每月多天的固定支出不產生交易，每一期金額都是預計金額 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B57 | 每月至少要選一天 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B58 | 選的每一天都必須在 1 到 31 之間 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B59 | 當月沒有的日子排到月底，和其他天撞在同一天時那個月只算一次 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B60 | 每月固定要付把當月每一天都算進去 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B61 | 未來月份依選的天數推算 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B62 | 本月待處理列出當月的每一次 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B63 | 只用舊的單一每月日期建立時，視為只選那一天 | [每月多天.feature](../truth/features/backend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-B64 | 記下本次建立一筆支出並連到本期 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B65 | 記下本次建立的支出標示來源為固定項目 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B66 | 已入帳的期不能再次記下本次，帳上只保留一筆支出 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B67 | 計畫暫停期間的期不能記下本次 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B68 | 連結既有支出到本期時該期已入帳且不新增支出 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B69 | 一筆支出只能連到一期 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B70 | 已入帳的期不能再連結其他支出 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B71 | 只能把支出連到期 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B72 | 連結金額不同的支出時不調整該期預計金額 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B73 | 略過本期後該期不計入支出 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B74 | 已入帳的期不能略過 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B75 | 同一來源事件重送記下本次時回覆前次結果，不產生第二筆支出 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-B76 | 同一來源事件用在另一期時被拒絕，帳本不變 | [每期入帳.feature](../truth/features/backend/固定與分期/每期入帳.feature) | 1 | 0 |
| PL-F01 | 新增固定支出時即時預覽接下來的扣款日期 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F02 | 新增固定支出表單說明月底日期的排法 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F03 | 確認入帳按下後立即停用，連按兩次只送出一次 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F04 | 已處理期數大於 0 時要求選擇是否補建歷史交易 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F05 | 分期進度顯示已處理期數、剩餘期數與預計剩餘金額 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F06 | 一筆支出已連到其他期時連結失敗並顯示原因 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F07 | 記下本次可以改實際金額，入帳後可以查看支出 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F08 | 訂閱漲價時可以調整這期和之後的金額 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F09 | 可以結束計畫，不必刪除 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F10 | 刪除計畫前要確認，並說明已入帳的支出會保留 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F11 | 略過一期要先確認，且不新增支出 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F12 | 載入失敗時不顯示成沒有計畫 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F13 | 新增計畫的回應遺失時重按儲存不會多建一個 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F14 | 新增分期時顯示每期金額與最後一期的尾差 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F15 | 付款方式跟著付款來源的類型帶入，手動選過就不再覆蓋 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 3 | 0 |
| PL-F16 | 本月已入帳的期，重新整理後仍列在本月 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F17 | 新增固定支出時分類先選大類，大類有子類別時再選子類別 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F18 | 摘要以每月固定要付為主數字，拆成固定與分期，並顯示已付與還要付 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F19 | 記下本次後每月固定要付改用實付金額，已付跟著增加 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F20 | 有暫停中的計畫時，摘要註明另有幾個暫停中，金額不算進去 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F21 | 接下來 6 個月列出每月固定要付，並在分期付完後的第一個月標出少了多少 | [固定與分期頁.feature](../truth/features/frontend/固定與分期/固定與分期頁.feature) | 1 | 0 |
| PL-F22 | 選指定日期時用日曆點選多天，換掉每月日期與開始月份欄位 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F23 | 點選的日期即時列出次數與合計 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F24 | 沒點任何日期時無法儲存 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F25 | 計畫列顯示下一次的日期，而不是每月幾日 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F26 | 調整日期時已處理的日期無法取消 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F27 | 調整日期儲存後，新加的日期出現在該計畫的各次裡 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F28 | 日期都過完時計畫列提示加日期 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F29 | 總覽的待處理每一次各佔一列，顯示該次的日期 | [指定日期.feature](../truth/features/frontend/固定與分期/指定日期.feature) | 1 | 0 |
| PL-F30 | 固定支出的每月扣款日用 1–31 的格子點選，可以點好幾天 | [每月多天.feature](../truth/features/frontend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-F31 | 再點一次已選的日子會取消 | [每月多天.feature](../truth/features/frontend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-F32 | 一天都沒點時無法儲存 | [每月多天.feature](../truth/features/frontend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-F33 | 分期的每月扣款日只能點一天，點別天會換過去 | [每月多天.feature](../truth/features/frontend/固定與分期/每月多天.feature) | 1 | 0 |
| PL-F34 | 計畫列顯示每月的所有扣款日 | [每月多天.feature](../truth/features/frontend/固定與分期/每月多天.feature) | 1 | 0 |
