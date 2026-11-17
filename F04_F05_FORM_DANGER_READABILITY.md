# A4｜表單與危險操作的可讀性（F04、F05）

> 日期：2026-11-14（Asia/Taipei）
> 狀態：**已實作，本機已覆蓋範圍通過獨立複查；loading 補驗、Safari／實際使用者辨識仍待完成，不標整體驗收完成。**
> 依據：[PRODUCT_AUDIT.md](./PRODUCT_AUDIT.md) F04／F05、[DESIGN.md](./DESIGN.md) 色彩角色、[COLOR_VISION_REVIEW.md](./COLOR_VISION_REVIEW.md)。

## 1. 修正前量測（色票計算，WCAG 相對亮度）

| 配對 | 灰綠 Light | 灰綠 Dark | 藍橙 Light | 藍橙 Dark | 參考 |
|---|---|---|---|---|---|
| 輸入框邊界 control／paper | **1.63** | **1.99** | 3.86 | 4.31 | 3:1 |
| 輸入框邊界 control／bg | **1.46** | **2.18** | 3.50 | 4.91 | 3:1 |
| Mantine 輸入框 focus 邊界（primary filled）／paper | 5.05 | 3.02 | 6.12 | **2.58** | 3:1 |
| Mantine 按鈕 focus 外框（同上） | 5.05 | 3.02 | 6.12 | **2.58** | 3:1 |
| 捷徑撤銷／邀請作廢：白字／red.7 | **3.84** | **3.84** | **3.84** | **3.84** | 4.5:1 |
| 同上 subtle 紅字／paper | **3.00** | 5.09 | **3.28** | 4.81 | 4.5:1 |
| 刪除 subtle 紅字／hover 底 error-soft | **4.37** | 6.39 | 5.51 | 7.18 | 4.5:1 |
| 其他刪除（brick）：白字／error-fill | 5.71 | 5.71 | 6.48 | 6.48 | 4.5:1 |
| 錯誤文字 error／paper | 5.22 | 6.94 | 6.48 | 7.96 | 4.5:1 |

**新發現（稽核未列）：**
1. Dark 模式下，Mantine 元件（輸入框、按鈕、Segmented、Checkbox 等）的 focus 用 `primary-color-filled`（ramp 第 7 階）：藍橙對 paper 約 2.5803:1，未達 3:1；灰綠約 3.0226:1，已達門檻但餘裕小，不能列為低於 3:1。自製元件的 `:focus-visible` 用 `--color-primary`，所以全站有兩套焦點樣式。實際元件是否另有焦點線索，仍須瀏覽器驗證。
2. 灰綠 Light 的刪除按鈕 hover 時，紅字對淡紅底 4.37:1。

藍橙配色的輸入框邊界已依 DESIGN.md 調過，只有灰綠需要改。

目前 theme 的 primaryShade 為 7；`color="red"` 填色背景的 3.84:1 對應 red.7（#f03e3e），不是 red.8（#e03131，白字約 4.51:1）。以上是色票層級計算，不代表已量測所有實際畫面的相鄰背景；通過判定使用未四捨五入值。

## 2. 變更內容

### 2.1 輸入框邊界（F04）

- 只改灰綠的 `control` token，比照藍橙的對比水準：
  - Light `#bcc4bc` → `#737e76`（paper 3.85、bg 3.45、primary-soft 3.28）
  - Dark `#46504a` → `#76817a`（paper 4.13、bg 4.51、primary-soft 3.31）
- `line`（Card／列表分隔線）不動，維持安靜的版面。
- 會跟著變深的還有其他用 `--color-control` 的地方（例如圖表上期比較色）。實作時逐一列出並截圖確認。

### 2.2 統一鍵盤焦點

- 新增語意 token `--color-focus` = 各配色的 `primary-strong`（DESIGN.md 已定 focus-light／focus-dark）：

  | | 灰綠 Light | 灰綠 Dark | 藍橙 Light | 藍橙 Dark |
  |---|---|---|---|---|
  | focus／paper | 6.97 | 9.21 | 8.10 | 9.44 |
  | focus／bg | 6.23 | 10.06 | 7.34 | 10.75 |

- Mantine 的 `.mantine-focus-auto` 和自製的 `:focus-visible` 統一為「2px 實線、外距 2px」；一般中性表面使用 `--color-focus`。上述比值只適用 paper／bg，不能視為所有背景的通過證據。
- **有色表面例外**：儲存成功通知 `.save-toast` 的背景是 primary-fill，目前白色焦點框具有足夠對比。若在灰綠 Light 改成 primary-strong，對該背景只有約 1.38:1。此處應使用語意化的 on-fill 焦點色（可沿用 on-primary），或經實測的雙色焦點框；保持相同線寬／外距，不強制全站只用一種色值。
- 輸入框 focus：邊界改 `--color-focus`，另加 1px 內圈，**用線條變粗表示焦點，不只靠換顏色**。
- 內圈使用不影響尺寸的方式（例如 inset shadow）；取得／失去焦點時欄位尺寸與鄰近按鈕位置不變。確認外框沒有被 overflow、Dialog、Drawer 或固定導覽裁掉／遮住。
- 錯誤欄位 focus 仍是焦點色的粗框；錯誤由下方的文字與符號表示（見 2.4），避免紅框加焦點框時兩種顏色混在一起。

### 2.3 危險操作（F05）

- 捷徑「撤銷」、邀請「作廢」從 `color="red"` 改成既有的 `brick` 角色（解析為 error／error-fill token），四種組合的白字對比會是 5.71–6.48。
- 觸發用的 subtle 刪除按鈕統一寫成 `variant="subtle" color="brick"`，拿掉零散的 `c="var(--color-error)"` 覆寫（resolver 已經給出同樣的字色）。
- 灰綠 Light 的 `error-soft` `#f1ddd8` → `#f6e8e4`（hover 紅字 4.78）。
- **非顏色線索**：
  - 刪除類（刪除、確認刪除、刪除計畫、刪除退款）加 lucide `Trash2` 圖示，圖示設 `aria-hidden`，按鈕名稱保持原動詞。
  - 撤銷、作廢、取代並還原、確認復原：不加垃圾桶，因為它們不是刪除；靠具體動詞和現有的確認影響說明。
- 填色危險按鈕的底色對 Dark paper 只有 2.44–2.93。按鈕靠文字標籤辨識，跟填色主按鈕一樣，這次不改。
- 上述決定已核准：撤銷／作廢／取代並還原不強加垃圾桶；底色邊界在不是必要辨識線索時，可保持目前色值。仍需確保標籤文字、必要圖示、焦點與選取狀態符合各自對比要求，不能將此豁免套用到純圖示按鈕或其他必須靠輪廓辨識的控制項。

### 2.4 錯誤訊息符號

- `.form-error` 和 Mantine 欄位錯誤（`.mantine-InputWrapper-error`）前面加警示圓圈符號（CSS mask，跟文字同色）。用 CSS 加在一處，不必改 55 個呼叫點；符號不會被螢幕閱讀器念出，錯誤文字與 `role="alert"` 維持不變。
- CSS 圖示以空字串 content 搭配 mask 作裝飾，不插入需要朗讀的字元。保留既有錯誤文字、aria-invalid／aria-describedby 關聯及原本的 live／alert 語意，不要求全部改成 role="alert"；長訊息仍可換行。不能只靠圖示表意。

## 3. 不在範圍內

- 預設配色不改（仍是灰綠），Card 分隔線、圖表配色、收支色都不動。
- 第二批的 F06 之後各項，以及 A3 實機驗收。
- 實際使用者辨識驗收：仍要使用者用自己的手機確認，這次不能用模擬或量測代替。

## 4. 驗證

1. **單元測試**：新增 token 對比測試，直接讀 `ledger-colors.ts`，四種組合各檢查 control、focus、error、danger 配對是否達到參考值，避免以後改色時退步。
2. **瀏覽器量測**（Playwright，Windows Chromium）：四種組合 × TextInput／NumberInput／Select／日期，分別量 default／hover／focus／error 的 computed border／outline；所有危險按鈕量 default／hover／focus／loading／disabled 的文字與背景，計算實際對比後輸出 JSON。
   - 以鍵盤 Tab／Shift+Tab 驗證焦點，補查 Button、ActionIcon、Checkbox、Radio、Segmented、Menu 與儲存成功通知上的按鈕；包括下拉浮層、Modal／Drawer 與容器邊緣，不能只比較靜態色票。
   - 半透明及 color-mix 色需依實際底色合成再計算。真正 inactive 的 disabled 元件另列為 WCAG 對比豁免，不用一般文字 4.5:1 一律判失敗；loading 需依當時是否可操作及其必要提示分別檢查。
3. **截圖**：記帳表單、交易明細刪除確認、捷徑撤銷、邀請作廢、固定計畫刪除，四種組合各一張，另加灰階版本，檢查不看顏色也能分辨焦點、錯誤和危險動作。
4. **回歸**：既有單元測試與相關 E2E 全部重跑。結果照實記錄，失敗就附上輸出。

Safari／iPhone 的實機表現不在 Windows 驗證範圍。A4 的 Safari 與實際使用者辨識可在實際 iPhone 上獨立驗收，不必等待 Mac；Mac 簽章是 A3 新捷徑流程的前置，兩者可分開安排。

## 5. 核准與依據（2026-11-14）

核准時依本文件修訂後的範圍實作 A4，兩項提問均同意。修訂內容為灰綠焦點 3.02:1 的判定、red.7 的色階標示、有色背景焦點例外、不造成位移的焦點粗框，以及裝飾圖示與驗證方式。核准當時尚未修改應用程式碼；後續實作與複查見第 6、7 節。

- [W3C Non-text Contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)：必要辨識線索至少 3:1；可由清楚文字／圖示辨識時，不一律要求按鈕外邊界達 3:1。焦點等必要狀態仍須分別檢查。
- [W3C Focus Visible](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)：鍵盤操作時有可見、持續的焦點指示。
- [W3C Contrast Minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)：一般文字 4.5:1，真正不可操作的元件有豁免。

## 6. 實作結果（2026-11-14）

### 6.1 變更

| 檔案 | 內容 |
|---|---|
| src/styles/ledger-colors.ts | 灰綠 `control` Light `#737e76`／Dark `#76817a`；灰綠 Light `error-soft` `#f6e8e4`；四組色票新增 `focus`（= primary-strong）；匯出 `ledgerPalettes` 供測試 |
| src/styles/mantine.css | 輸入框 focus（含錯誤欄位）改焦點色＋1px inset 內圈；Mantine focus-auto／Segmented／Switch 焦點改 `--color-focus`；選單 hover 底色改 `--color-bg`；`.form-error`／欄位錯誤加警示符號 |
| 自製焦點規則（ledger-base、ledger-shell、analysis、balances、records、workbench） | `--color-primary` → `--color-focus` |
| src/styles/ledger-base.css | 儲存通知按鈕：焦點用 on-primary；底色由提亮改為加深，另加白色內框 |
| shortcut-panel、invite-panel | `color="red"` → `brick` |
| records/[id]、balances/[id]、fixed-plan-workspace | 刪除類加 `Trash2`（aria-hidden）；移除零散 `c="var(--color-error)"`（選單項保留，Menu.Item 沒有 variant resolver） |
| tests/styles/ledger-contrast.test.ts、vitest.config.ts | 色票對比單元測試（45 項） |
| tests/verification/form-danger-readability.spec.ts | 四種組合的瀏覽器量測、截圖與灰階截圖 |

### 6.2 實作中新發現並一併修正

1. **儲存通知「再記一筆」文字不足**：白字疊 16% 白底，灰綠 3.93、藍橙 4.40（hover 灰綠 3.22）。改為加深底後為 6.91／7.58（hover 8.14／8.86）。
2. **灰綠 Dark 選單「刪除計畫」hover 4.18**：Mantine 選單 hover 用內建灰 `#424242`；改用 `--color-bg` 後為 7.58。
3. **錯誤欄位聚焦時仍為紅框＋焦點內圈混色**：Mantine 的 error+focus 規則權重較高；已補選擇器，現為焦點色粗框。
4. **SegmentedControl 焦點未被覆蓋**：藍橙 Dark 2.94；補足權重後 10.75。

### 6.3 瀏覽器量測（Windows Chromium，computed style，合成後底色）

180 組配對全部達參考值；44 項非顏色線索（垃圾桶有無、焦點內圈與邊界同色、錯誤符號）全部符合；20 項 focus 前後尺寸／位置量測均無位移。各組最低值：

| 項目 | 灰綠 L | 灰綠 D | 藍橙 L | 藍橙 D | 參考 |
|---|---|---|---|---|---|
| 輸入框邊界（Text／Number／Select／日期） | 3.85 | 4.13 | 3.86 | 4.31 | 3 |
| 輸入框 focus（含錯誤欄位） | 6.97 | 9.21 | 8.10 | 9.44 | 3 |
| 錯誤欄位邊界／錯誤文字 | 5.22 | 6.94 | 6.48 | 7.96 | 3／4.5 |
| subtle 危險按鈕 hover（最低狀態） | 4.78 | 6.39 | 5.51 | 7.18 | 4.5 |
| 填色危險按鈕文字 | 5.71 | 5.71 | 6.48 | 6.48 | 4.5 |
| 刪除計畫選單項（最低狀態） | 4.66 | 5.64 | 5.87 | 6.85 | 4.5 |
| 按鈕／ActionIcon／Switch／Checkbox／Radio／Menu／Segmented 焦點（最低） | 6.23 | 7.48 | 7.34 | 8.12 | 3 |
| 儲存通知焦點（on-primary） | 5.53 | 5.53 | 6.12 | 6.12 | 3 |

量測方式注意：減少動態效果時，全站 transition 為 0.01ms，取得焦點的瞬間會讀到初始外框；量測等待兩個畫格後讀值。App 送出表單後會自動聚焦第一個錯誤欄位，量「未聚焦的錯誤狀態」前先讓欄位失焦。

產物：test-results/verification/a4/measurements.json，以及每組畫面的原色／灰階截圖（記帳錯誤＋焦點、交易刪除、捷徑撤銷、邀請作廢、固定計畫刪除、選單鍵盤焦點、儲存通知）。灰階使用 DevTools achromatopsia 模擬，不是使用者視覺。

### 6.4 回歸

- 型別檢查、ESLint：通過。
- 單元測試：22 檔、261 項通過（含新增 45 項）。
- `npm run test:verification`：51 項通過（新增 A4 規格之前的完整套件）；A4 規格 25 項另行通過。
- 前端 E2E（`npm run test:frontend`）：304 項通過，11.6 分鐘。此次執行開始於 SegmentedControl 焦點選擇器修正之前；該修正只改一條 CSS 選擇器的權重，之後由 A4 規格 25 項重新驗證，未再重跑整套前端 E2E。

### 6.5 未涵蓋與後續

- **loading 狀態**未逐一量測；disabled 屬 WCAG 豁免，未列入失敗判定。
- **浮層底色**：Mantine Popover／Menu／Select 下拉使用內建白色（Light）與 `#2e2e2e`（Dark），未跟帳本色票。對比量測均合格，不在 A4 範圍，列為後續整理。
- Safari／iPhone 實機與實際使用者辨識驗收：待安排實際 iPhone 測試，可獨立於 A3 的 Mac 簽章進行；A4 不標整體驗收完成。

## 7. 獨立複查（2026-11-14）

本輪重新檢閱實際 token、Mantine／自製控制項焦點、儲存通知有色表面、危險操作及裝飾警示符號，未修改應用程式碼。

### 本輪重跑

- `npm run test:verification -- form-danger-readability.spec.ts appearance.spec.ts amount-validation.spec.ts adjacent-amounts.spec.ts`：**43 passed，0 failed／skipped／flaky**（A4 25＋配色 3＋F01 7＋相鄰金額 8）。
- `npm run test:unit`：**22 檔、261 項通過**。
- `npm run typecheck`、`npx eslint src tests scripts`：通過。
- 重新產生的量測包含四組配色／明暗：180 配對全部達設定門檻、44 項非顏色線索均存在、20 項欄位聚焦前後尺寸與位置均無變動；焦點量測紀錄中未出現外框為 none／0px 的情況。
- 實際檢視原色記帳錯誤／焦點、通知有色底上的焦點、交易刪除確認及灰階捷徑撤銷畫面；未在這些畫面發現阻擋本輪通過的新問題。
- 測試使用新建隔離資料庫，結束後已刪除並停止伺服器；本次 Next 自動加入的 tsconfig／next-env 路徑已還原。

報告與量測備份：`evidence/a4-review/`。

### 結論與界線

A4 在目前已覆蓋的本機範圍內通過複查，原記帳／配色回歸亦通過。180 配對是選定畫面的量測集合，不代表全站所有狀態均已符合 WCAG 或通過實際使用者辨識。

- loading 尚未逐一驗證；現有 Mantine Button 在 loading 時會 disabled，但仍需補查載入提示是否清楚及穩定，不以一般 enabled 文字對比直接套用。
- 焦點測試可再加強：除對比外，直接斷言必要外框的線型、寬度及可見性；目前部分量測只將這些資訊寫在 note，不能保證未來外框消失時一定會測試失敗。
- Safari／實體裝置與實際使用者辨識維持待驗收。此次未重跑整套前端 BDD 或後端 BDD；第 6 節的全套結果是實作 session 的紀錄。
