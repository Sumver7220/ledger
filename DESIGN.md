---
name: 日常記帳
description: 快速記帳、看懂月花費與固定支出的共用介面規範
colors:
  bg-light: "#f1f4f8"
  paper-light: "#ffffff"
  ink-light: "#172331"
  muted-light: "#526174"
  line-light: "#d9e1eb"
  control-light: "#738399"
  primary-light: "#245cc7"
  primary-soft-light: "#e5eeff"
  focus-light: "#1749ad"
  income-light: "#1f5f9e"
  expense-light: "#a54712"
  error-light: "#a13c43"
  error-soft-light: "#fce8eb"
  bg-dark: "#101722"
  paper-dark: "#192333"
  ink-dark: "#edf3fc"
  muted-dark: "#a8b8cc"
  line-dark: "#2d3d52"
  control-dark: "#76879e"
  primary-dark: "#8db9ff"
  primary-soft-dark: "#253b5c"
  focus-dark: "#a8caff"
  income-dark: "#8ab8ec"
  expense-dark: "#ffb16e"
  error-dark: "#ff9caa"
  error-soft-dark: "#3a2430"
  action-fill: "#245cc7"
  action-hover: "#1749ad"
  danger-fill: "#a13c43"
  danger-hover: "#863039"
  on-fill: "#ffffff"
typography:
  page-title:
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.3
  section-title:
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: 'system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "Microsoft JhengHei", sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  data:
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  metric:
    fontSize: "2rem"
    fontWeight: 600
    lineHeight: 1.2
  caption:
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  control: "8px"
  panel: "12px"
  modal: "16px"
  sheet: "20px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.action-fill}"
    textColor: "{colors.on-fill}"
    rounded: "{rounded.control}"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.action-hover}"
    textColor: "{colors.on-fill}"
  button-destructive:
    backgroundColor: "{colors.danger-fill}"
    textColor: "{colors.on-fill}"
    rounded: "{rounded.control}"
    height: "44px"
---

# Design System：日常記帳

## Overview

**狀態：配色切換已局部實作；其他 Phase 3 規範與頁面提案等待確認。**

2026-11-14 補充：使用者同意把配色做成系統內可切換功能。已限定實作「灰綠／藍橙」配色與原有明暗模式的獨立切換，預設保留灰綠，選擇存在目前瀏覽器。此段是上述狀態的局部更新；以下頁面、導航、資料口徑與元件改版仍屬提案。實作色票集中於 `src/styles/ledger-colors.ts`，theme 組態在 `ledger-theme.ts`。

依據 [PRODUCT.md](./PRODUCT.md)、[PRODUCT_DECISIONS.md](./PRODUCT_DECISIONS.md) 與 Phase 1 實際畫面。這份文件定義下一版共用規範；現有程式的差異不是已經完成的修改。頁面內容、流程與資料口徑見 [UI_SPEC.md](./UI_SPEC.md)。

依使用者本輪同意試作的方向，改以清楚的藍色主動作、橙色支出及中性背景呈現；Dark Mode 採深藍灰表面與較亮的互動文字。財務數字與動作優先，裝飾保持克制。核心特徵是容易掃讀的金額、清楚的財務口徑、熟悉的元件與穩定的操作位置。

- 一套系統支援快速記帳與月回顧。
- 跨頁共用月份、篩選、金額、交易列與狀態表達。
- 延續已安裝 Mantine 9.7.4；新控制項先選元件庫能力，再處理必要組合。
- 沿用產品名稱、版面與元件架構，本提案調整資訊層次、控制項對比、共用尺度及元件狀態。
- 此階段僅有文件與設計示意圖。色值計算不等於瀏覽器、Safari 或輔助科技驗收。
- 納入色覺差異的設計需求後，非顏色辨識成為必要驗收條件。本輪另試作藍橙配色，減少低彩度灰綠的視覺；預設介面仍提供文字與形狀線索，並不宣稱藍色適合所有色覺差異。

## Colors

YAML 是提案色值的單一表。後續實作映射至現有 ledger-theme.ts 的語意變數，頁面不得另存一份色票。

### 語意映射

| 角色 | Light token | Dark token | 使用方式 |
|---|---|---|---|
| 頁面背景 | bg-light | bg-dark | 畫布、較低層背景 |
| 內容表面 | paper-light | paper-dark | 表單、面板、彈層 |
| 主要文字 | ink-light | ink-dark | 標題、內容、一般金額 |
| 輔助文字 | muted-light | muted-dark | 日期、分類、口徑；重要錯誤保持至少正文輔助字級 |
| 裝飾分隔 | line-light | line-dark | Card／列表分界，不承擔唯一操作邊界 |
| 控制邊界 | control-light | control-dark | Input、Select、必要的圖形輪廓 |
| 互動文字／選取 | primary-light | primary-dark | 連結、選取圖示、活動導航文字 |
| 選取背景 | primary-soft-light | primary-soft-dark | 活動導航、已選條件；文字使用 ink，加勾選／實體標記 |
| Focus | focus-light | focus-dark | 鍵盤輪廓；2px，外距 2px |
| 收入 | income-light | income-dark | 收入金額／圖例，配合文字或正號 |
| 支出 | expense-light | expense-dark | 支出／淨支出圖例，配合明確標籤與符號 |
| 錯誤文字 | error-light | error-dark | 欄位與操作失敗 |
| 錯誤背景 | error-soft-light | error-soft-dark | 錯誤回饋區 |
| 填色主動作 | action-fill／on-fill | 相同 | Light／Dark 都使用白字深藍，hover 用 action-hover |
| 填色危險動作 | danger-fill／on-fill | 相同 | 取代零散 red variant，hover 用 danger-hover |

notice-ink／notice-soft／notice-line 角色延續，用於提醒、資料不完整與結果不確定；Phase 4 須隨中性新背景重新驗證相鄰對比。現有 muted-strong、primary-strong、line-strong 可保留為相鄰角色；Phase 4 整合時不得讓相同角色在 CSS 與 Mantine 漂移。

### 本次具體色值調整

2026-11-14 藍橙版本取代先前灰綠提案；僅設計文件與示意圖，未套用 App。藍色集中於動作、連結與選取，橙色集中於支出；避免為裝飾增加第三套高彩度強調。

- 控制邊界 Light：現況 #bcc4bc → 提案 #738399。
- 控制邊界 Dark：現況 #46504a → 提案 #76879e。
- 危險動作與錯誤改為莓紅角色，與藍色主動作、橙色支出分工；仍須有動詞、圖示與確認影響。
- 主動作 hover 統一深藍，讓兩種模式的白字有穩定對比。
- 裝飾線維持柔和，避免所有面板都變成厚重框線。
- warning／success／info 不各加一套品牌色：提醒沿用 notice，完成沿用主色與「已完成／已入帳」文字，資訊使用一般文字與圖示。
- 選取區與來源 Badge 的小字統一用 ink，避免 Light 的 primary 文字對 soft 底不足 4.5:1；primary 可保留為輔助圖示／品牌色。

### 綠色弱與非顏色辨識

預設介面必須符合以下規範，不以另開一個「色弱模式」取代。

| 資訊 | 必要的非顏色線索 |
|---|---|
| 當前導航 | 文字加粗、Desktop 3px 側邊線／Mobile 明顯底線，並有 aria-current |
| 已選類型、篩選 | 勾選或實體外框與選取語意；淺藍背景只作輔助 |
| 成功／錯誤 | 成功勾選與具體結果；錯誤警示符號、欄位文字及修正方式 |
| 儲存／刪除 | 具體動詞，刪除另有垃圾桶圖示與確認影響；不能靠藍／紅區分 |
| 收入／支出／退款 | 明確名稱、正負號、金額；顏色僅輔助 |
| 多系列圖表 | 系列名稱與讀值，加實線／虛線、填滿／外框或標記形狀，並有資料表 |
| 文字連結 | 底線、箭頭或明確控制項外觀；不只改成藍字 |
| 期次狀態 | 「已入帳／待處理／略過」文字與不同圖示，不用彩色圓點獨立表意 |

色覺差異會因人而異。綠色弱不能直接視為完全無法辨認綠色，也不能從對比比值推定每個人一定分得清。

- 先作 Light／Dark 的原色、灰階及 deutan 模型參數 0.6／1.0 檢查。
- 1.0 為模型的強端點壓力測試；0.6 亦僅是測試參數，不代表任何人的實際程度。
- 模擬與數值核對只能發現風險。實際驗收請實際使用者辨識當前頁、選中類型、錯誤、收支與操作，不必說出顏色名稱。
- 若仍有辨識困難，調整明暗、輪廓、字體與必要色值；主題偏好不能凌駕操作可辨識性。

依據：[W3C Use of Color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)。模型與本輪檢查範圍見 [COLOR_VISION_REVIEW.md](./COLOR_VISION_REVIEW.md)。

### 計算核對

以 sRGB 相對亮度計算，顯示值僅四捨五入作閱讀，判定使用原始值。

| 配對 | 比值約 | 用途 |
|---|---:|---|
| control-light／paper-light | 3.86:1 | 必要控制邊界 |
| control-light／bg-light | 3.50:1 | 背景上的控制邊界 |
| control-dark／paper-dark | 4.31:1 | 必要控制邊界 |
| control-dark／bg-dark | 4.91:1 | 背景上的控制邊界 |
| control-light／primary-soft-light | 3.31:1 | 選取背景上的輪廓 |
| control-dark／primary-soft-dark | 3.08:1 | 選取背景上的輪廓 |
| on-fill／action-fill | 6.12:1 | 主動作一般文字 |
| on-fill／action-hover | 8.10:1 | 主動作 hover |
| on-fill／danger-fill | 6.48:1 | 危險動作一般文字 |
| on-fill／danger-hover | 8.42:1 | 危險動作 hover |
| muted-light／paper-light | 6.32:1 | 輔助文字 |
| primary-light／paper-light | 6.12:1 | 互動文字 |
| primary-light／primary-soft-light | 5.25:1 | 淺色按鈕文字 |
| income-light／paper-light | 6.59:1 | 收入文字 |
| expense-light／paper-light | 5.98:1 | 支出文字 |
| error-light／paper-light | 6.48:1 | 錯誤文字 |
| ink-light／primary-soft-light | 13.63:1 | 選取／來源小字 |
| focus-light／paper-light | 8.10:1 | 焦點輪廓 |
| muted-dark／paper-dark | 7.82:1 | 輔助文字 |
| primary-dark／paper-dark | 7.91:1 | 互動文字 |
| primary-dark／primary-soft-dark | 5.66:1 | 淺色按鈕文字 |
| income-dark／paper-dark | 7.63:1 | 收入文字 |
| expense-dark／paper-dark | 8.85:1 | 支出文字 |
| error-dark／paper-dark | 7.96:1 | 錯誤文字 |
| ink-dark／primary-soft-dark | 10.13:1 | 選取／來源小字 |
| focus-dark／paper-dark | 9.44:1 | 焦點輪廓 |

[文字對比依據](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、[非文字對比依據](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)。Phase 4 仍需量測實際 computed styles、相鄰背景、hover／focus 與圖形。

### 財務與圖表

- 正向收入用藍、支出用橙；退款明寫「退款」，避免用收入色暗示薪資增加。
- 普通列表可以中性數字搭配清楚正負號；不能只靠顏色分類。
- 分類長條採同一支出色，文字提供金額；上期比較可用 control 色。無需為每類增加新顏色。
- 收支同圖時，支出採填滿、收入採外框／虛線或其他形狀差異，並直接標明名稱與數值；不以藍／橙配色本身作通過依據。
- 退款使淨額為負時保留負值及說明，不裁成 0；占比分母為 0 或負值時顯示「—」，不顯示假比例。
- 有意義的圖形與狀態需足夠對比；網格與裝飾線可較淡，但不能是唯一讀值線索。

## Typography

沿用系統繁中字體。root 維持使用者瀏覽器字級設定，提案 rem 數值以預設 16px 換算，不鎖死整頁縮放。

| 角色 | 預設尺寸／字重／行高 | 使用 |
|---|---|---|
| 頁面標題 | 24px／600／1.3 | 每頁一個 h1 |
| 區塊標題 | 18px／600／1.4 | 主要區塊 h2 |
| 正文 | 16px／400／1.55 | 表單說明、重要狀態、內容 |
| 標籤／按鈕 | 14px／500–600／1.4 | 控制項名稱，手機輸入文字採 16px |
| 密集資料 | 14px／400–600／1.5 | 桌面交易列、表格；手機主要列採 16px |
| 輔助小字 | 12px／400／1.5 | 次要時間、資料範圍；不單獨承載重要警告 |
| 主要金額 | 32px／600／1.2 | 總覽主要支出 |
| 次要金額 | 24px／600／1.25 | 預算剩餘、固定計畫摘要 |

金額使用 tabular-nums、千分位及 NT$；對齊數字尾端。主標籤已說清楚是支出時，可用正數量級顯示並附「已扣退款」；淨收支及交易列保留正負。相同位置跨頁採同一慣例。

長項目可換行最多兩行；金額保持可讀。商家與項目相同時省略重複文字；截斷名稱仍能透過明細讀全，觸控不依賴 hover Tooltip。說明文字最大約 65–75ch，不對資料表硬套正文行長。

## Layout

### 尺度與響應式

| 層級 | 提案 | 說明 |
|---|---|---|
| 間距 | 4／8／12／16／24／32px | 沿用現有尺度；所有常用頁面先對齊此尺度 |
| Compact | 320–639px | 單欄、16px 頁邊、16px panel 內距 |
| Medium | 640–920px | 24px 頁邊；摘要可雙欄，底部導航 |
| Wide shell | 921px 起 | 延續 230px 側欄、24–40px 頁邊 |
| 內容區雙欄 | 主內容可用寬度至少 960px | 總覽採約 7:5；不足時自然單欄，避免只看 viewport 就硬排 |
| 段落／區塊距離 | 24px；密集區 16px | 用間距表達分組，不把每行都包成 Card |
| 控制項間距 | 8–12px | 標籤至輸入 8px；欄位群組之間 16px |
| 主輸入／主按鈕高度 | 44px 起 | 手機及觸控控制維持 44px；桌面密集次要動作可 36px |
| 列高 | 56px 起、按內容增高 | 長內容不硬壓固定高度；同排金額與動作有獨立空間 |

保留現有 920px 導航切換，減少改動成本。44px 是產品觸控目標；[WCAG AA 最小目標及例外](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) 另行判斷，不把所有 36px 桌面控制一概判違規。

### 捲動與安全區

- 總覽、分析、設定及一般長內容自然垂直捲動。
- 紀錄／對帳可延續桌面足夠高度時的單一清單捲動區；矮螢幕退回自然頁面捲動。
- 不以 overflow:hidden 隱藏未解決的內容。
- 手機導航預留 68px＋safe-area 底部；內容與 Toast 預留相應距離。
- 頁首 sticky 不能遮住聚焦控制；手機頁首可隨頁捲動，讓內容有足夠空間。
- 表格的局部水平捲動有區域名稱、焦點與提示，右側欄位可到達。320px 或放大狀態不得整頁水平溢出。
- Modal／Drawer 內只保留一個主要垂直內容區，動作 footer 在可用高度內；實體鍵盤與安全區另驗。

### 層級

內容為基底；sticky 頁首／清單表頭低於全域回饋，Drawer／Modal 高於一般頁面，其內 Select／日期 portal 在該彈層之上。使用 Mantine 的層級機制整合，避免各頁任意堆疊 z-index。Toast 不能蓋住錯誤、目前焦點或儲存鍵。

## Elevation & Depth

一般 Card 與列表保持平面，靠背景、間距與分隔表達層級。選取使用柔和底色及文字／圖示。

浮動選單、Modal、Drawer 與 Toast 可使用共用陰影：Light 為 0 8px 24px rgb(16 23 34 / 12%)；Dark 為 0 8px 24px rgb(0 0 0 / 32%)，另保留必要輪廓。遮罩延續 Light 32%／Dark 55% 深藍黑透明色。陰影不是辨識控制項的唯一方式。

狀態轉場 120–180ms，限 opacity／transform 及必要顏色；尊重 reduced-motion，取消裝飾位移、保留狀態可見。頁面載入直接進入任務。

## Shapes

控制項 8px、一般 panel 12px、桌面 Modal 16px、手機底部 Sheet 上緣 20px。小型來源／狀態 Badge 可較圓，保持文字可讀，不把所有資訊做成膠囊。

細線用於分組；可輸入區使用 control 邊界。危險動作以文字與語意色辨識，不靠變更按鈕形狀。

## Components

### 共用元件契約

| 元件 | 優先沿用／組合 | 行為與規格 |
|---|---|---|
| PageHeader | 現有頁首＋Mantine Group／Title | 一個標題、一個月份／期間脈絡；明細有明確返回 |
| MonthSwitcher | 現有 MonthSwitcher＋MonthPickerInput | 上／下月與選月，名稱可讀；跨頁傳遞已選月份 |
| Button | Mantine Button／ActionIcon | 同區一個主要提交；次要 default／subtle；危險使用統一角色 |
| FormField | TextInput／NumberInput／Select／日期 | label、單位、必填、錯誤可關聯；關鍵錯誤導向欄位 |
| 記帳類型 | SegmentedControl，四類 | 保留支出／收入／借款／代墊，正確群組語意及鍵盤 |
| EntryOverlay | 桌面 Modal／手機底部 Drawer | 採已安裝能力，保留草稿與原本快捷入口，portal／焦點行為整合驗證 |
| TransactionRow | 共用交易列 | 項目、金額、日期／分類；來源可辨識、重複商家省略，動作一致 |
| SourceBadge | Mantine Badge 或一般文字＋圖示 | ink 文字；「Web／捷徑／帳單補記」只按確有資料表達；未能區分手動捷徑與 Apple Pay 時統一「捷徑」 |
| FilterBar | TextInput／Select／Badge | 常用搜尋先顯示，進階可展開；套用條件、重設與完整合計可見 |
| FinancialSummary | 共用金額與說明組合 | 期間、口徑、缺資料／錯誤狀態明確；淨收支不稱銀行餘額 |
| FixedPeriodRow | 既有期次列 | 計畫／實付與狀態分開；可看交易／記本期／連結舊支出／略過 |
| BreakdownList | 分類／商家／項目排序列表 | 金額、筆數與可追查入口；完整資料聚合，不只算已載入 50 筆 |
| StatePanel | Alert／Skeleton／Empty state 組合 | 局部 loading、明確重試、零資料下一步；不擅自改成 0 |
| Confirmation | Mantine Modal | 明確影響、取消／具體確認，失敗保留情境，不使用通用「確定」 |

Mantine 線上 [Modal 文件](https://mantine.dev/core/modal/) 作互動參考；目前線上為 9.8，本機是 9.7.4。本輪已核對本機 Drawer／NumberInput 型別存在；實作仍以安裝版 API 為準，不要求升級套件。

### 所有互動控制的狀態

| 狀態 | 視覺與操作 |
|---|---|
| Default | 角色清楚、可操作邊界與文字有對比 |
| Hover／Pressed | 適當加深；重要資訊不只在 hover 出現 |
| Focus | 明顯 2px focus ring；Tab 次序符合閱讀順序 |
| Selected | ink 文字＋勾選／輪廓／側線，背景作輔助，與 aria 狀態一致 |
| Disabled | 保留可辨識標籤；附近說明不可操作原因 |
| Loading | 原位置顯示進度，阻止重複送出；不移除表單值 |
| Error | 警示符號、欄位就近錯誤與必要說明；使用者知道如何修正 |
| Success | 勾選＋簡短 status 結果及資料更新；可「再記一筆」，不必額外確認 |

### 金額輸入與草稿

金額必須在未被改成另一個數字的情況下驗證。尤其 0、負值、小數、空白不可默默改成 1 或四捨五入入帳。本機 NumberInput 有 clampBehavior 可配置；Phase 4 先重現並選擇保留原值的做法，再驗證鍵盤、貼上、失焦與送出。

Esc／遮罩關閉未儲存表單時延續既有草稿；重新開啟回到同一筆。明確取消若有內容，確認是否捨棄。成功後產生乾淨新表單；網路不確定時可安全重試。更改記帳類型不能未提示丟掉已填內容。

## Do's and Don'ts

- 以同一元件、相同語意與資料口徑處理跨頁金額。
- 一般分組用間距與少量面板，保留安靜的視覺。
- 對手機提供可觸控的閱讀與操作，不以縮小字級換容量。
- 不替沒有資料的來源、卡片、消費品項或財務結果補造結論。
- 不將未連結固定計畫的交易統稱可變支出。
- 不加入逐筆捷徑核准、裝飾動畫、更多圖表或新元件庫作為預設。
- 文件與示意圖是設計提案；正式通過與實作驗收分別記錄。

