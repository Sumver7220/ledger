# F01 金額輸入驗證：修正與驗證紀錄

日期：2026-11-14（Asia/Taipei）。範圍：PRODUCT_DECISIONS.md 第 5 節 A1／PRODUCT_AUDIT.md F01。原始審查內容保留在 PRODUCT_AUDIT.md，本文件只記錄這次的修正與驗證。

## 修正前重現（本輪實測，未沿用舊報告）

以隔離驗證資料庫啟動 App，用 Chromium 操作「記一筆」與交易明細「修改」：

| 操作 | 畫面 | 實際請求／儲存 |
|---|---|---|
| 新增，金額 `0`，點儲存 | 表單關閉、顯示已儲存 | POST `amount: 1`，存成 NT$ 1 |
| 新增，金額 `0`，Tab 離開後點儲存 | 同上 | POST `amount: 1`，存成 NT$ 1 |
| 新增，金額 `0`，按 Enter | 留在 0 並顯示錯誤 | 沒有送出（與上兩種不一致） |
| 新增，金額 `-5`，點儲存 | 表單關閉 | POST `amount: 5`，存成 NT$ 5 |
| 編輯 500 元交易，改成 `0` 點儲存 | 顯示已儲存 | PATCH `amount: 1`，存成 NT$ 1 |
| 編輯，清空金額點儲存 | 欄位變成 1 | 同上，變成 NT$ 1 |
| 代墊分攤金額 `0` 點儲存 | 欄位變成 1 | — |

## 根因

1. Mantine `NumberInput` 預設 `clampBehavior="blur"`，欄位設 `min={1}`。點儲存按鈕會先讓欄位失焦，0 在送出驗證前被夾成 1；按 Enter 不失焦，所以結果不同。
2. `allowNegative={false}`、`allowDecimal={false}` 會刪掉輸入中的負號或小數點，`-5` 變成 `5`。
3. 編輯頁以 `Number(value) || 0` 保存金額，空白變 0，再被夾成 1；草稿只存數字，無法保留原輸入。

## 修正

- `src/lib/amount-input.ts`：`checkAmount(raw, { min })` 只回傳原值或錯誤，不夾值、不四捨五入。上限 2,000,000,000 與 API schema 相同；`min` 依表單規則為 1 或 0。
- `src/components/amount-input.tsx`：`AmountInput` 包裝 Mantine `NumberInput`，固定 `clampBehavior="none"`、保留負號／小數輸入，畫面文字就是驗證與送出的值。
- `src/components/mobile-sheets.tsx`（記一筆）：金額、代墊「自己分攤」（可為 0）、各對象分攤金額改用 `AmountInput`。點儲存、Enter、失焦後儲存都在送出時以原始文字驗證；非法時不送請求，錯誤顯示於欄位下方（`aria-invalid`、`aria-describedby`），並聚焦第一個錯誤欄位。失焦只檢查已填值，修正後即時清除錯誤。金額欄位改用 `withAsterisk` 標示必填，空白改由中文錯誤處理，不再出現瀏覽器原生英文提示。
- `src/app/(ledger)/records/[id]/page.tsx`（交易明細修改）：金額改用 `AmountInput`，送出前先驗證，非法時不送 PATCH、不結束編輯。
- `src/lib/transaction-draft.ts`：草稿新增選填的 `amountText` 保存原始輸入；`amount` 只同步合法值。非法金額也算未儲存修改，重新整理或離開時仍保留原輸入。舊版草稿沒有此欄位時照舊讀取。

錯誤文案：

| 輸入 | 訊息 |
|---|---|
| 空白 | 請輸入金額 |
| 0、小數 | 金額需為大於 0 的整數元（沿用後端、捷徑與 `記帳表單.feature` 的同一句） |
| 負數 | 金額不可為負數 |
| 超過上限 | 金額不可超過 NT$ 2,000,000,000 |
| 可為 0 的欄位填小數 | 金額需為 0 以上的整數元 |

後端 schema 未修改：所有交易金額仍為 `int().min(1).max(2_000_000_000)`，非法值回 422。

## 驗證

- 單元測試：`tests/domain/amount-input.test.ts`（空白、0、-0、負數、小數、超過上限、非數字、前導零、上限值、min 0）、`tests/domain/transaction-draft.test.ts` 新增 3 項（非法值保留原文且不進 PATCH、合法 1 依原值、草稿還原 `amountText`）。`npx vitest run`：21 檔、190 項通過。
- 瀏覽器驗證：`npm run test:verification -- amount-validation.spec.ts appearance.spec.ts`，使用 runner 新建的隔離 PostgreSQL，結束後刪除。結果見下方「最終執行結果」。
  - 新增：5 種非法值 × 3 種送出方式（點儲存／Enter／Tab 後點儲存），欄位值不變、錯誤與欄位關聯、沒有 POST、交易數不變。
  - 新增：1、1234、2,000,000,000、007（存成 7）以三種方式送出，資料庫金額與通知一致。
  - 送出失敗（模擬 500）：項目、商家、金額全部保留，沒有寫入。
  - 編輯：同樣 15 種組合沒有 PATCH、資料庫維持 500；非法 0 重新整理後仍顯示 0；1／2468／77 以三種方式儲存，資料庫與明細顯示一致。
  - 代墊：自己分攤 0 合法、對象分攤 0 被擋；修正後存入付款合計 300、自己分攤 0。
  - API：POST／PATCH 帶 0、-1、1.5、2,000,000,001、字串、null 都回 422，資料不變。
  - 畫面：Desktop 1440 灰綠淺色、Mobile 390 藍橙深色、Mobile 390 灰綠深色、Tablet 820 藍橙淺色，錯誤訊息在可視範圍且無橫向捲動；截圖在 `test-results/verification/artifacts/amount-validation-amount-e-*`。
  - 配色切換既有 3 項測試同輪通過。
- `npx tsc --noEmit`、`npx eslint src tests scripts` 通過。

### 最終執行結果

| 命令 | 結果 |
|---|---|
| `npm run test:verification -- amount-validation.spec.ts appearance.spec.ts` | 10 passed（F01 7 項＋配色 3 項） |
| `npm run test:frontend` | 304 passed（含既有 `記帳表單.feature` 小數提示） |
| `npm run test:backend` | 359 scenarios／2284 steps passed |
| `npx vitest run` | 21 檔／190 項 passed |

三組瀏覽器與 BDD 測試都使用 runner 自建的隔離資料庫，結束時已刪除；沒有連線或修改正式帳務資料。runner 啟動 Next dev 時加入 tsconfig／next-env 的暫存路徑，已還原成執行前內容。

注意：在 Windows 上，若工作目錄是小寫 `d:\…`，vitest 會因磁碟代號大小寫不同載入兩份模組，全部測試檔報 `Cannot read properties of undefined (reading 'config')`。請從 `D:\…\web` 執行。這是環境問題，與本次修改無關。

## 相鄰金額欄位盤點（本輪未修改）

下列欄位仍是 Mantine 預設 `clampBehavior="blur"`，有同類「失焦夾值」風險；各自規則不同，需逐一確認後再改，不一律套同一限制：

| 位置 | 欄位 | 規則 | 風險 |
|---|---|---|---|
| 交易明細（退款） | 退款金額 | min 1 | 0 會被夾成 1；空白經 `Number(value) \|\| 0` 變 0 |
| 交易明細（退款） | 自己分得、對象分得 | min 0 | 0 合法；負號會被刪除 |
| 交易明細（代墊分攤修改） | 自己分攤／對象分攤 | 0／1 | 對象分攤 0 會被夾成 1 |
| 往來明細、收回／歸還表單 | 收回／歸還金額、原始金額 | min 1 | 0 會被夾成 1 |
| 固定與分期 | 新的金額、分期總額、每期預計金額、實付金額 | min 1 | 0 會被夾成 1 |
| 固定與分期 | 扣款日 1–31、總期數 1–360、已付期數 0–360 | 範圍 | 超出時被夾到邊界（例如 35 日變 31 日） |
| 預算 | 總預算、預計收入、分類預算 | min 0，空白＝未設定 | 0 合法並保留；本輪未改動 |

## 驗證界線

- 只在本機 Chromium 與 viewport 模擬中驗證；未在實體 iPhone Safari 測試數字鍵盤與貼上行為。
- 捷徑 API 規則未改動（仍由 `shortcut-entry` 單元測試覆蓋），本輪未做捷徑實機驗收。
- 上表相鄰表單只盤點，未修正、未做瀏覽器回歸。

## 獨立複查（2026-11-14）

本次重新閱讀 AmountInput、checkAmount、新增表單、交易修改與草稿儲存程式，並獨立重跑下列驗證，未修改應用程式碼：

- `npm run test:verification -- amount-validation.spec.ts appearance.spec.ts`：10 passed，0 failed／skipped／flaky。使用新建隔離資料庫，結束後已刪除並停止測試伺服器。
- `npm run test:unit -- tests/domain/amount-input.test.ts tests/domain/transaction-draft.test.ts`：2 檔、36 項通過。
- `npm run typecheck` 與本次 F01 相關檔案 ESLint 通過。
- 實際檢視本輪 Desktop 灰綠淺色、Mobile 藍橙深色／灰綠深色、Tablet 藍橙淺色的錯誤畫面；錯誤內容及儲存操作均可見。
- 此次測試的 tsconfig／next-env 暫存路徑已還原。複查結果備份於 `evidence/f01-review/report.json`。

結論：原先指定的新增記帳與一般交易修改範圍通過此次複查。退款、往來結清、分攤修改、固定／分期等相鄰欄位仍列為已知後續工作，不將 F01 視為全站金額欄位均已完成。前述完整前後端 BDD 數字屬實作 session 的紀錄，本次沒有重跑全套 BDD；實體 iPhone Safari 仍未驗證。

## 後續：相鄰金額與整數欄位（A1-b，2026-11-14）

使用者在獨立複查後決定先補齊上方「相鄰金額欄位盤點」的表單，再進行捷徑事件重送（PRODUCT_DECISIONS.md 第 5 節 A1-b）。上方盤點表保留為修正前的紀錄。

### 修正前重現（本輪實測）

在隔離資料庫、未修改的程式上，對每個表單輸入非法值並點儲存：

| 表單 | 輸入 | 實際送出／結果 |
|---|---|---|
| 退款（一般支出） | 表單預填 0，未修改 | POST `amount: 1`，存成 NT$ 1 |
| 分攤修改 | 對象分攤 0 | PUT `amount: 1` |
| 代墊退款 | 自己分得 -5 | POST `selfAmount: 5` |
| 收回款項 | 0 | POST `amount: 1`，存成 NT$ 1 |
| 往來原始金額 | 0 | PATCH `originalAmount: 1`，存成 NT$ 1 |
| 固定計畫「記下本次」 | 0 | POST `actualAmount: 1` |
| 調整計畫金額 | 0 | POST `newAmount: 1` |
| 新增固定支出 | 每期金額 0、扣款日 35 | POST `plannedAmount: 1`、`dayOfMonth: 31` |
| 新增分期 | 總額 0、總期數 400、已付 500 | 畫面變成 1／360／360 |
| 預算 | 總預算 -5、預計收入 1.5 | PUT `totalBudget: 5`、`expectedIncome: 1`，已存入 |

根因與 F01 相同：Mantine 預設失焦夾值、`allowNegative`／`allowDecimal` 為 false 時刪掉負號或小數點、`Number(value) || 0` 把空白變 0。退款表單另外一打開就預填 0。

### 修正

- `src/lib/amount-input.ts`：新增 `checkOptionalAmount`（預算：空白＝未設定，0 合法）與 `checkWholeNumber`（扣款日、期數等整數範圍，超出時顯示錯誤，不夾到邊界）。
- `src/components/use-number-field.ts`（新增）：受控欄位 hook，保存原始輸入、失焦時檢查已填值、送出前驗證，非法時聚焦該欄位；`validateAll` 一次標示多欄位錯誤並聚焦第一個。
- 套用 `AmountInput` 與各自規則：
  - `src/components/debt-settlement-form.tsx`：收回／歸還金額，最小 1。
  - `src/app/(ledger)/balances/[id]/page.tsx`：結清修改、往來原始金額，最小 1。
  - `src/components/period-post-form.tsx`：實付金額，最小 1。
  - `src/components/fixed-plan-workspace.tsx`：新的金額、每期預計金額、分期總額最小 1；扣款日 1–31、總期數 1–360、已付期數 0–360。
  - `src/components/budget-workspace.tsx`：所有欄位 0 合法、空白＝未設定；錯誤改標在欄位上，取代原本的整頁訊息。
  - `src/app/(ledger)/records/[id]/page.tsx`：退款金額最小 1，新增時從空白開始；自己分得、對象分得最小 0，0 不列入分配；分攤修改的自己分攤最小 0、對象分攤最小 1。
- `src/lib/transaction-draft.ts`：分攤草稿保存原始文字，重新整理後仍顯示尚未修正的輸入。
- 後端 schema 未修改。跨欄位規則（退款不可超過可退金額、已付期數不可超過總期數、各期金額需大於 0）仍由後端判斷並顯示訊息，前端不自動改值。

新增的錯誤文案：

| 欄位 | 訊息 |
|---|---|
| 扣款日 | 請輸入扣款日／扣款日需為 1 到 31 的整數 |
| 總期數 | 請輸入總期數／總期數需為 1 到 360 的整數 |
| 已付期數 | 已付期數需為 0 到 360 的整數 |
| 可為 0 的金額填小數 | 金額需為 0 以上的整數元 |

### 驗證

- 單元測試：`amount-input.test.ts` 新增 `checkOptionalAmount`、`checkWholeNumber`；`transaction-draft.test.ts` 新增分攤草稿保留原文。原本「字串分攤值視為壞草稿」的斷言改為檢查物件等錯誤型別，因為現在字串就是合法的原始輸入。`npx vitest run`：21 檔／209 項通過。
- 瀏覽器驗證 `tests/verification/adjacent-amounts.spec.ts`（8 項）：每個表單的主要欄位以各自的非法值 × 三種送出方式（點儲存／Enter／Tab 後點儲存）測試，欄位值不變、錯誤與欄位關聯、沒有寫入請求；合法值（含 1、0 合法的欄位、扣款日 31、預算 0 與空白）依原樣存入資料庫；分攤草稿重新整理後保留 `0`；API 直接送非法值都回 4xx 且資料不變；退款與新增固定支出的錯誤畫面在 Desktop 1440 灰綠淺色、Tablet 820 藍橙淺色、Mobile 390 藍橙深色／灰綠深色可見、無橫向捲動。截圖在 `test-results/f01-adjacent-screens/`。
- 最終執行結果：

| 命令 | 結果 |
|---|---|
| `npm run test:verification -- adjacent-amounts.spec.ts amount-validation.spec.ts appearance.spec.ts` | 18 passed（相鄰 8＋F01 7＋配色 3） |
| `npm run test:frontend` | 304 passed |
| `npm run test:backend` | 359 scenarios／2284 steps passed |
| `npx vitest run` | 21 檔／209 項 passed |
| `npx tsc --noEmit`、`npx eslint src tests scripts` | 通過 |

全部使用 runner 自建的隔離資料庫，結束後已刪除；tsconfig／next-env 暫存路徑已還原。

### 已知行為與界線

- 欄位在表單中段（例如新增固定支出）時，點儲存會先讓欄位失焦並顯示錯誤，錯誤文字把儲存按鈕往下推，那次點擊不會送出。因為只有非法值會出現錯誤，結果仍是不寫入且錯誤可見，只是焦點不會自動移到第一個錯誤欄位；按 Enter 或再點一次則會聚焦。記帳表單的按鈕固定在底部，不受影響。
- `src/components/data-import-workspace.tsx` 的「已處理期數」（一次性舊資料匯入）仍是原本的 `NumberInput` 與 `Number(value) || 0`，本輪未改。
- 未在實體 iPhone Safari 驗證；捷徑未改動。

## A1-b 獨立複查（2026-11-14）

在使用者表示相鄰欄位已完成後，重新檢閱共用數字驗證、useNumberField、退款／分攤、往來、固定／分期與預算程式，並獨立執行：

- `npm run test:verification -- adjacent-amounts.spec.ts amount-validation.spec.ts appearance.spec.ts`：18 passed，0 failed／skipped／flaky；隔離資料庫已刪除、測試伺服器已停止。
- `npm run test:unit`：21 檔、209 項通過。
- `npm run typecheck` 與 A1-b 相關檔案 ESLint 通過。
- 實際查看本輪退款、固定支出的 Mobile 藍橙深色、Desktop 灰綠淺色及 Tablet 藍橙淺色錯誤截圖，主要錯誤與操作仍可讀取。

結論：A1-b 列出的日常金額／整數表單，在非法輸入不改值、不寫入，以及各欄位合法值依原值儲存的範圍內通過複查。預算的 0／空白、自己分攤／退款分配的 0 與期數／日期範圍維持各自規則；原 F01 與配色回歸亦通過。

保留的收尾項目：

1. **P2，首次點擊與聚焦**：上節已記錄失焦錯誤展開推動儲存按鈕的行為。現有測試以不寫入、錯誤可見為通過條件，不能據此聲稱第一次點擊一定已完整執行送出驗證與聚焦；後續需補這項互動的精準驗收。
2. 一次性舊資料匯入的「已處理期數」仍使用舊控制項，保持列為未處理範圍。
3. 本次未重跑整套前後端 BDD，也未驗證實體 iPhone Safari；上節全套 BDD 數字是實作 session 的紀錄。

此次未修改應用程式碼。複查報告備份於 `evidence/f01-adjacent-review/report.json`；測試新增的 tsconfig／next-env 暫存路徑已還原。
