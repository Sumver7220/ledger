# 色覺辨識設計檢查

> 日期：2026-11-14（Asia/Taipei）  
> 狀態：Phase 3 提案修訂；未修改應用程式碼，尚待使用者與實際裝置確認。  
> 依據：納入色覺差異的設計需求，及 [DESIGN.md](./DESIGN.md)／[UI_SPEC.md](./UI_SPEC.md)。

後續更新：使用者已同意將配色做成系統內可切換功能。灰綠／藍橙切換的實作與瀏覽器證據見 [THEME_SWITCH_VERIFICATION.md](./THEME_SWITCH_VERIFICATION.md)。本文件以下保留原先設計模擬的檢查範圍；實際使用者辨識與實體裝置驗收仍待完成。

## 1. 必要設計條件

預設介面須透過文字、符號、輪廓與明暗表達重要資訊。使用者指出灰綠提案在模擬下過於灰暗，本輪依其同意試作藍色主動作、橙色支出、中性背景與莓紅錯誤。這是待確認的配色方案，沒有修改 App。

藍色主要用於記帳／儲存、連結與選取；橙色用於支出與支出圖形。收入保留藍色系並有「收入／＋」；不能只依藍色區分收入和操作。綠色弱與全色盲不同；灰階仍只是另一項壓力測試。

色覺差異的類型與程度因人而異，不從「綠色弱」推定完全無法辨認綠色。模型參數也不代表任何人的實際程度。

## 2. 本次修訂

| 檢查項目 | 發現／風險 | 修訂 |
|---|---|---|
| 選取狀態 | 原提案部分導航只以底色與字重區分，個人辨識風險仍在 | Desktop 加側線，Mobile 加底線；類型與切換項加勾選／實體外框，配合選取語意 |
| 來源小字 | 前輪灰綠 primary／soft 約 4.29:1；來源不該靠色塊辨識 | 本輪 ink／soft，Light 約 13.63:1、Dark 約 10.13:1；來源名稱不依賴色塊 |
| 儲存／刪除 | 先前灰綠與紅色在模型下可能接近；本輪用藍色主動作與莓紅危險動作，仍不以色相作唯一線索 | 保留具體動詞，危險動作有垃圾桶圖示與確認影響 |
| 成功／錯誤 | 顏色不能是唯一回饋 | 成功勾選＋具體結果，錯誤警示符號＋欄位說明 |
| 收支與圖表 | 藍／橙仍須有其他辨識依據 | 保留收入／支出／退款名稱、正負號；多系列圖例用填滿／外框或線型差異 |
| 連結／期次 | 綠字／色點可能不足以表達用途 | 箭頭／底線或按鈕外觀；期次保留文字與圖示 |

以上為設計提案的檢查與修訂，沒有回頭將其列為 Phase 1 已驗證的 App 缺陷。

## 3. 檢查方式與結果

- 重新產生並視覺檢視五張藍橙設計板，保留非顏色標記；舊灰綠產物留存於上一層資料夾作歷史比較。
- 另產生 Light／Dark 的原色、deutan 模型參數 0.6／1.0，以及灰階對照。
- 模型以 sRGB 解碼至 linear RGB、矩陣轉換、限制顯示範圍後再編碼。對照圖是色票模型示意，不是真實視覺的重現。
- 1.0 採強端點作壓力測試；0.6 是另一個設計檢查參數。
- 共記錄 88 組配對：兩種主題 × 四種條件 × 十一種文字／控制角色，包含互動文字、淺色按鈕文字及收支文字。此選定集合均達設定的亮度比參考值。另有 26 組原色色票／hover／焦點等配對核對，亦達設定參考值。
- 原始顏色配對以一般文字 4.5:1、必要控制輪廓 3:1 為參考。模型轉色後比值只作補充風險檢查，不能等同 WCAG 認證或「所有綠色弱者都能使用」。
- 灰階檢視中仍可由勾選、輪廓、動詞、正負與圖例形狀分辨示例資訊。這是對設計示意圖的人工檢查，不是 App 功能測試。

### 產物

- [修訂手機總覽][mobile]
- [修訂固定支出／快速記帳][flows]
- [原色與模型 0.6 對照][comparison]
- [手機完整畫面模型 0.6 示意][phone-model]
- [強端點與灰階對照][stress]
- [88 組配對與模型參數][checks]

未重新啟動 App，也沒有新的 DOM、Safari、iPhone 或輔助科技通過結果。其他尺寸、表單及圖表的實作狀態仍須在 Phase 4 驗證。

## 4. 使用者驗收

實作後請使用者用自己的手機，分別在 Light／Dark 完成：

1. 找出目前頁面與已選的記帳類型。
2. 區分儲存與刪除，讀懂未完成輸入的錯誤。
3. 分辨收入、支出、退款，以及計畫已入帳／待處理。
4. 在圖表讀出指定系列、金額並到原始紀錄。

驗收以任務是否清楚、是否需猜測為準，不要求辨認或說出顏色名稱。若仍困難，調整明暗、標記、字體或必要色值，再重測。此項仍待完成。

## 5. 來源

- [W3C Use of Color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)：顏色不能是唯一資訊線索。
- [W3C Contrast Minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) 與 [Non-text Contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)：文字及必要圖形輪廓的對比參考。
- [Colour 官方模型實作](https://colour.readthedocs.io/en/develop/_modules/colour/blindness/machado2009.html) 及 [預計算矩陣](https://raw.githubusercontent.com/colour-science/colour/develop/colour/blindness/datasets/machado2010.py)：使用 deutan 0.6／1.0 矩陣作示意檢查，對應 Machado、Oliveira、Fernandes 的研究模型。

[mobile]: evidence/design-phase3/blue-orange/overview-mobile-themes-accessible.png
[flows]: evidence/design-phase3/blue-orange/fixed-and-entry-mobile-accessible.png
[comparison]: evidence/design-phase3/blue-orange/color-vision-check.png
[stress]: evidence/design-phase3/blue-orange/color-vision-stress-check.png
[checks]: evidence/design-phase3/blue-orange/color-vision-checks.json


[phone-model]: evidence/design-phase3/blue-orange/overview-mobile-deutan06.png
