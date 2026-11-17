# 介面配色切換：實作與驗證

日期：2026-11-14（Asia/Taipei）。範圍僅為使用者同意的灰綠／藍橙配色切換。

## 實作結果

- 於現有「外觀」選單加入「介面配色」，保留明暗模式獨立選擇。
- 保留灰綠為預設；藍橙採設計提案的背景、文字、主動作、收支、錯誤與控制邊界。
- 共用語意色與 Mantine ledger／brick 色階集中於 `src/styles/ledger-colors.ts`；色彩元件設定沿用 `ledger-theme.ts`，沒有逐頁複製色票。
- 瀏覽器保存配色、同來源分頁同步；頁面第一次繪製前套用偏好，儲存不可用時保持當頁切換能力。沒有新增帳號欄位、API 或資料庫 migration。
- 沒有改動原有記帳、分析、固定支出與導航流程，也沒有將設計示意數字寫入真實帳本。

## 自動與視覺驗證

命令：`npm run test:verification -- appearance.spec.ts`。使用 runner 新建的隔離 PostgreSQL 資料庫，結束後刪除該資料庫並停止測試伺服器。

三項瀏覽器測試涵蓋：

1. 配色與明暗獨立切換、重新整理保留、跨分頁同步及跟隨作業系統明暗；切換期間沒有帳務寫入請求，也沒有收集到頁面或 hydration 錯誤。
2. Desktop 1440×1000、Tablet 820×1180、Mobile 390×844，各兩種配色及兩種明暗，共 12 組畫面；另核對外觀浮層、記帳表單的主按鈕及 hover，並走查紀錄、分析、固定與分期、設定頁。
3. 鍵盤選取與焦點返回、禁止瀏覽器儲存時仍能操作、阻擋 hydration 程式後保存配色仍能在初次畫面套用。

最終執行結果：**3 passed，0 failed，0 flaky**。`npm run typecheck` 與變更檔案 ESLint 通過。最終結果見 `test-results/verification/report.json` 與同資料夾的 artifacts。測試產生的 tsconfig／next-env 路徑已還原到執行前內容，沒有留下此次測試的組態修改。

此次實際 App 畫面（隔離空帳本）：

- [Mobile 外觀選單](evidence/theme-switch-implementation/mobile-appearance-menu.png)
- [Desktop 外觀選單](evidence/theme-switch-implementation/desktop-appearance-menu.png)
- [藍橙記帳表單](evidence/theme-switch-implementation/mobile-blue-entry.png)

## 驗證界線

- 瀏覽器測試是本機 Chromium 與 viewport 模擬；未驗證實體 iPhone、Safari 或使用者實際辨識結果。
- 此輪使用隔離空帳本驗證配色，不取代新增／修改／刪除帳務的完整回歸。
- 偏好儲存在瀏覽器，沒有跨裝置帳號同步。瀏覽器禁止儲存時不保證重開後保留。
- 安裝圖示與 manifest 仍是原有靜態品牌設定，尚未處理 PWA 瀏覽器外框色；其他設計提案仍待逐項實作。
- 原先五張 Phase 3 設計板是版面提案，不是本輪正式產品截圖。此次只接入配色選擇。
