# 日常記帳 現況

| 項目     | 內容 |
| -------- | ---- |
| 專案     | `ledger` |
| 設定     | [spec.config.json](spec.config.json) |
| 最後更新 | 2026-12-24（記一筆改版） |

## 1. 專案是什麼

個人記帳網站：快速記下收支，回顧時看得懂錢花去哪裡。每個人有自己的帳本，可以互相唯讀查看，也可以一起記一趟旅行的花費再結算。除了網頁，還能用 iPhone 捷徑手動記帳，或在 Apple Pay 付款後自動記下。

Next.js（App Router）、React、Mantine；資料在 PostgreSQL（Prisma），登入用 Better Auth，部署在 Vercel。推送 `main` 會自動部署到正式環境，建置時一併套用資料庫遷移。程式碼照下面的功能地圖分資料夾，規範見 [專案架構](../ARCHITECTURE.md)。

## 2. 功能地圖

| 模組 | 規則 | 目前狀態 | 最近變更 |
| ---- | ---- | -------- | -------- |
| TX 收支 | [索引](rules/TX.md)、[後端](truth/features/backend/收支/)、[前端](truth/features/frontend/收支/) | 上線 | 2026-12-13 存並記下一筆、商家・項目標題 |
| RF 退款 | [索引](rules/RF.md)、[後端](truth/features/backend/退款/)、[前端](truth/features/frontend/退款/) | 上線 | — |
| LN 往來 | [索引](rules/LN.md)、[後端](truth/features/backend/往來/)、[前端](truth/features/frontend/往來/) | 上線（低頻，入口已隱藏） | — |
| PL 固定與分期 | [索引](rules/PL.md)、[後端](truth/features/backend/固定與分期/)、[前端](truth/features/frontend/固定與分期/) | 上線 | 2026-11-25 每月多天與指定日期 |
| BL 帳單對帳 | [索引](rules/BL.md)、[後端](truth/features/backend/帳單對帳/)、[前端](truth/features/frontend/帳單對帳/) | 上線 | — |
| BG 預算 | [索引](rules/BG.md)、[後端](truth/features/backend/預算/)、[前端](truth/features/frontend/預算/) | 上線 | — |
| OV 總覽與查詢 | [索引](rules/OV.md)、[後端](truth/features/backend/總覽與查詢/)、[前端](truth/features/frontend/總覽與查詢/) | 上線 | 2026-12-13 金額加上 $ |
| PT 互相查看 | [索引](rules/PT.md)、[後端](truth/features/backend/互相查看/)、[前端](truth/features/frontend/互相查看/) | 上線 | 2026-11-18 新增 |
| TR 旅行 | [索引](rules/TR.md)、[後端](truth/features/backend/旅行/)、[前端](truth/features/frontend/旅行/) | 上線 | 2026-12-01 同伴與建立者權限相同 |
| SC 捷徑 | [索引](rules/SC.md)、[後端](truth/features/backend/捷徑/) | 上線 | 2026-12-02 先問商家再問品項 |
| ST 設定 | [索引](rules/ST.md)、[後端](truth/features/backend/設定/)、[前端](truth/features/frontend/設定/) | 上線 | 2026-12-03 總覽加分頁 |
| IM 資料匯入與備份 | [索引](rules/IM.md)、[後端](truth/features/backend/資料匯入與備份/)、[前端](truth/features/frontend/資料匯入與備份/) | 上線 | — |
| NV 導覽與版面 | [索引](rules/NV.md)、[前端](truth/features/frontend/導覽與版面/) | 上線 | — |
| LG 登入 | [索引](rules/LG.md)、[前端](truth/features/frontend/登入/) | 上線 | — |
| SU 註冊 | [索引](rules/SU.md)、[前端](truth/features/frontend/註冊/) | 上線 | — |

「目前狀態」用：規劃中／開發中／上線／停用。模組代碼定義在 spec.config.json 的 modules；ID 的 `B` 是後端、`F` 是前端。

## 3. 共用概念

- **帳本**：每個使用者一本，彼此獨立。
- **金額**：新台幣整數元；畫面寫法見 [前端共用 DSL](truth/features/frontend/dsl.md) 的「金額顯示」。
- **記帳日期**：使用者選的日期，決定這筆屬於哪個月；月份與「今天」一律依台北時間（TX-B01、TX-B02）。
- **往來款**：借出、借入、代墊與他人代付產生的應收應付，和收支分開計算。
- **來源事件識別**：同一個記帳事件重送時不會重複入帳（TX-B63、TX-B64、SC-B16）。
- **版本**：修改時帶版本，避免覆寫別處剛改的內容（TX-B61）。

## 4. 進行中與已知限制

- 進行中的 change：無
- 已知問題與限制：見 [known-issues.md](known-issues.md)
- 已廢除的規則：見 [retired-rules.md](retired-rules.md)

## 5. 規則

規則全文在各模組的 `.feature`，索引在 [rules/](rules/)（產生物，不手改）。句型定義在各模組的 `dsl.md`。

## 6. 變更紀錄

新的在上面。導入前的紀錄依 [CHANGELOG](../CHANGELOG.md) 與 [來源說明](SOURCES.md) 整理，查不到推翻原因的寫「原因未記錄」。

| 日期 | change | 摘要 | 推翻 |
| ---- | ------ | ---- | ---- |
| 2026-12-24 | — | 1.9.1：手機打開記一筆時從底部升起；系統設定減少動態時不播。不改任何規則 | |
| 2026-12-24 | [entry-form](changes/2026-12-24-entry-form.md) | 1.9.0：記一筆改版：手機固定數字鍵盤、金額可打算式、項目選填、分類先載好不再跳動（新增 TX-F47～F54、NV-F21～F26） | 「取消」改成 ✕（NV-F05、NV-F12、TX-F45）；打開時焦點由項目改為金額、不再有摘要（NV-F10、TX-F43） |
| 2026-12-24 | — | 1.8.3：分析頁還沒載入完就切到別頁，不再被拉回分析頁；手機上很大的金額不會超出卡片（known-issues #15、#16）。不改任何規則 | |
| 2026-12-24 | [feature-folders](changes/2026-12-24-feature-folders.md) | 程式碼依功能分資料夾，並訂出專案規範（[ARCHITECTURE.md](../ARCHITECTURE.md)），違反時測試會擋下；API 檔案不再直接操作資料庫。不改任何規則 | |
| 2026-12-24 | [tidy-architecture](changes/2026-12-24-tidy-architecture.md) | 整理架構：畫面統一用 `src/lib/api.ts` 跟伺服器要資料；金額上限、付款方式、台北日期各只寫一次；拆開三個大檔案；刪掉沒用到的樣式與檔案。不改任何規則 | |
| 2026-12-24 | [fewer-db-round-trips](changes/2026-12-24-fewer-db-round-trips.md) | 1.8.2：每次操作依序來回資料庫的次數少約三到七成；補寫第一次使用的規則 ST-B28、ST-B29。不改任何行為 | |
| 2026-12-24 | — | 1.8.2：TX-B12 補修：1.8.1 讓代墊和第一位對象的建立時間相同，所有紀錄裡的先後不固定，改成對象一定晚於代墊（commit 9be2a48） | |
| 2026-12-23 | — | 1.8.1：TX-B12 補「依填寫順序」：代墊的分攤對象不再偶爾亂序（commit e10fe61） | |
| 2026-12-23 | [fast-backend-tests](changes/2026-12-23-fast-backend-tests.md) | 後端測試從約 6 分鐘降到約 20 秒，每次都比對 API 合約；修正過時的合約；推送 `main` 前自動檢查。不改網站行為 | |
| 2026-12-23 | — | 導入規格流程：805 條規則補上 ID、建立本檔，並補寫既有行為的規則 TX-F46；不改任何行為 | |
| 2026-12-13 | — | 1.8.0：金額加 $、標題寫成商家・項目、存並記下一筆、月曆任一天可記 | 台幣由 NT$ 或純數字改為 $：使用者要求（2026-12-13） |
| 2026-12-03 | — | 1.7.0：設定改成總覽加分頁 | 單頁設定改為分頁：原因未記錄 |
| 2026-12-02 | — | 1.6.0：分類、付款來源與付款方式可自訂順序 | 捷徑改為先問商家再問品項：原因未記錄 |
| 2026-12-01 | — | 1.4.0：旅行同伴可記帳、修改與結算 | 原本只有建立者能操作：原因未記錄 |
| 2026-11-30 | — | 1.3.0：旅行專案 | |
| 2026-11-25 | — | 1.2.0：固定支出可每月多天或指定日期 | |
| 2026-11-24 | — | 1.1.0：顯示每月固定要付的金額 | |
| 2026-11-23 | — | 1.0.0：新介面、分析頁與互相查看 | |
| 2026-11-15 | [monthly-spending](changes/2026-11-15-monthly-spending.md) | 分析頁新增單月去向：分類、商家、項目，並與上月同期比較 | 分析頁預設由近 6 個月改為本月 |
| 2026-11-14 | [detail-return](changes/2026-11-14-detail-return.md) | 看完明細回到原本的搜尋、頁次與位置 | 刪除後由一律回「所有紀錄」改為回到原本的條件 |
| 2026-11-14 | [shortcut-source](changes/2026-11-14-shortcut-source.md) | 標出捷徑記的交易，可依來源篩選 | |
| 2026-11-14 | [form-readability](changes/2026-11-14-form-readability.md) | 加強表單邊界、鍵盤焦點與危險按鈕的對比 | |
| 2026-11-14 | [palette-and-color-vision](changes/2026-11-14-palette-and-color-vision.md) | 可切換灰綠與藍橙配色，重要資訊不只靠顏色 | |
| 2026-11-14 | [shortcut-retry](changes/2026-11-14-shortcut-retry.md) | 捷徑斷線後可補送，不會重複記帳 | |
| 2026-11-14 | [amount-validation](changes/2026-11-14-amount-validation.md) | 不合法的金額保留原文並顯示錯誤，不再悄悄改值 | |
