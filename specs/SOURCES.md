# 規格來源

2026-11-08 從同機原記帳專案的 `specs/truth/contracts` 與 `specs/truth/features` 複製到本專案。複製前確認兩份專案的 `src/contracts/api.ts` SHA-256 相同；不是依現有程式倒寫出一套假定已通過的規格。

來源：`前一版專案/specs/truth/`。此路徑只記錄來源，執行與重新產生型別不依賴它。包含 30 個後端與 16 個前端 feature 檔及其 DSL。

必要的原型 `前一版專案/prototype/index.html` 同時複製至 `tests/fixtures/prototype/index.html`，僅供隔離瀏覽器的匯入保存驗證；不作為正式網站入口。

本專案後續調整：

- OpenAPI 補充每頁 50／最多 100、完整合計與日合計、微秒排序、同條件游標及月曆日期明細分頁。
- 手機記帳摘要驗收包含第一輪已新增的付款方式。
- 月曆切換步驟不要求重複下載相同月份；已完整載入的小月份可以直接使用，大月份的獨立日分頁由 `tests/verification/records.spec.ts` 驗證。
- 測試的路由抵達斷言採可等待的 URL 檢查，保留原有帳務與內容斷言。
- 2026-11-11 新增 iPhone 捷徑記帳：後端 `捷徑/捷徑記帳.feature`、前端 `設定/iPhone 捷徑.feature`、contract `groups/捷徑.yaml`，來源標記新增 `shortcut`。這組規格是在實作之後才補寫，事後經使用者審閱核准；並以刻意改壞實作（每個情境一個錯誤）確認 12 個後端情境都會失敗，不是只描述既有程式。
- 2026-11-18 新增互相查看帳本（2026-11-18 使用者審閱核准）：後端 `互相查看/配對與解除.feature`、`互相查看/查看對方帳本.feature`，前端 `互相查看/互相查看設定.feature`、`互相查看/查看對方帳本.feature`，contract `groups/互相查看.yaml` 與讀取操作的 `ledgerId` 查詢參數。規格先於實作撰寫。
