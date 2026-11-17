# N01 每月花費去向分析 技術計畫

狀態：**2026-11-16 N01 本機功能驗收通過、最終證據複查確認（第 27.4 節）；verify 仍因既有 After EPERM 失敗，未宣稱整套全綠。iPhone Safari／安裝版待驗，N01 不標記整體完成。**

最新：**第 27 節：新增總覽零淨額情境；verify 中 lint／typecheck／單元通過，後端 436／437（唯一失敗為 After EPERM，verify 因此中止），補跑未執行的前端 360／360、verification 96／96。不加功能，停在此處待 iPhone 驗收。**

依據：[N01_MONTHLY_SPENDING.md](./N01_MONTHLY_SPENDING.md)（第 8、9 節已核准，含 D1–D6 與「整月去向＋獨立同期比較」）。

## 0. 原則與已確認的計畫層級決定

- 最小改動：不改資料模型、不加 migration、不重寫既有趨勢 API 或紀錄頁；新功能以共用的小模組接入。
- **正規化只在 SQL 定義一次**：分組鍵與精確篩選都呼叫同一個 SQL 片段產生器，不在 JS 另寫一份 trim／lower（JS `trim()` 與 PostgreSQL `btrim()` 的空白集合不同、`toLowerCase()` 與 `lower()` 也可能不同，兩邊各做一次就無法保證「點進去合計相同」）。
- 計算規則放在純函式（domain／lib），以 Vitest 固定輸入驗證；API 與畫面只負責讀資料與呈現。

| # | 決定 | 建議 | 替代方案 |
|---|---|---|---|
| P1 | 「前後空白」的範圍 | ASCII 空白（空格、Tab、CR、LF）＋全形空格 U+3000＋不換行空格 U+00A0。這是去除空白，不是全半形字元合併，與規格 3.3「不做全半形合併」不衝突 | 只去 ASCII 空格（中文輸入法常產生的全形空格會分成兩組） |
| P2 | 下鑽網址中商家／項目的值 | 帶**該組顯示名稱**（例如 `merchant=Uber`），伺服器比對時兩邊都正規化；身分仍是正規化鍵，條件標籤可直接顯示原寫法 | 依規格字面帶正規化鍵（`merchant=uber`），標籤只能顯示小寫或另查名稱 |
| P3 | 總覽前三類的取得方式 | 核准獨立請求 `GET /api/v1/analysis/month?month=…&groups=category`，失敗只影響新區塊 | 合併 overview 亦可設計成局部失敗，但需擴充舊契約與載入狀態；本次不採用 |
| P4 | 紀錄頁筆數文字 | 修訂後核准：維持「N 筆」；僅支出篩選（含分析下鑽）有退款時補「（消費 P 筆、退款 R 筆）」；混合收入／往來的列表不顯示這個不完整分項 | 支出列表一律顯示分項也可，但本次只在有退款時補充；測試應依產品語意調整，不以避免改測試作為取捨理由 |
| P5 | 分析頁非法參數 | 修訂後核准：分組／排序／展開等呈現選項可回預設並清理；非法月份、起訖月份或反向／超限期間須顯示明確提示與重設操作，不默默換成本月數字 | 原草案所有參數一律靜默回預設不採用，避免把錯誤期間誤認為所查月份 |

P1、P2 採建議方案：只去六種指定的前後空白，內部空白不變；網址可帶伺服器提供的原始顯示名稱，但分組身分仍用 SQL 正規化鍵，不讓前端再正規化。規格 4.3 已同步此寫法。P3 採獨立請求；P4、P5 依上表修訂，不再沿用原草案的無條件規則。

## 1. 模組與檔案

| 類別 | 檔案 | 內容 |
|---|---|---|
| 新增 SQL 片段 | `src/server/spending-filters.ts` | `normalizedName(column)`、精確條件解析 `parseExactFilters(params)` 與對應的 SQL predicate；records 與月聚合共用 |
| 新增 domain | `src/domain/spending-periods.ts` | 依所選月份與台北今天算出整月期間、本期／上期比較期間與月份狀態（past／current／future） |
| 新增 domain | `src/domain/monthly-spending.ts` | 輸入已正規化的交易／退款列，輸出 totals、三種分組、子類拆解、占比可用性、比較差額與上期狀態 |
| 新增 server | `src/server/monthly-spending.ts` | 查詢涵蓋「上期比較起日」到「整月迄日」的消費與退款，以同一 SQL 陳述式或同一 RepeatableRead 快照讀取；正規化後交給 domain 計算 |
| 新增 route | `src/app/api/v1/analysis/month/route.ts` | 參數驗證與回應 |
| 修改 route | `src/app/api/v1/analysis/route.ts` | 僅新增伺服器台北 `asOf`，原數字與期間口徑不變 |
| 修改 | `src/server/records-search.ts`、`src/server/records-page-keys.ts` | 套用精確條件於交易、退款兩邊的 Prisma 合計／每日資料與 SQL 排序鍵；回應新增 `counts` |
| 新增 lib | `src/lib/analysis-url.ts` | 分析頁網址解析、正規化與產生（mode／month／by／sort／all 與舊的 fromMonth／toMonth） |
| 新增 lib | `src/lib/spending-sort.ts` | 三種排序、本月組優先、穩定 tie-break、預設可見列數 |
| 修改 lib | `src/lib/detail-return.ts` | 抽出共用的安全路徑檢查；新增 `parseAnalysisReturn()` 只接受 `/analysis` 與白名單參數 |
| 修改 lib | `src/lib/records-restart.ts` | 如需抽共用機制，records／analysis 的版本與消費訊號必須獨立；保留 records 現有介面與 F07 行為，避免跨頁重設 |
| 新增元件 | `src/components/monthly-spending-view.tsx` | 單月去向（摘要、比較區、花在哪裡） |
| 修改元件 | `src/components/analysis-workspace.tsx` | 加模式切換；趨勢模式只修未完整月比較文案 |
| 修改元件 | `src/components/records-workspace.tsx`、`src/app/(ledger)/records/page.tsx` | 新條件的狀態、標籤、網址，returnTo 與「‹ 花費分析」 |
| 修改 | `src/app/(ledger)/analysis/page.tsx`、`src/components/ledger-navigation.tsx` | 傳入新參數；主導覽「分析」觸發重新開始 |
| 修改 | `src/app/(ledger)/overview/overview-client.tsx` | 「花在哪裡」區塊（獨立載入／重試） |

## 2. API 契約

### 2.1 紀錄查詢新增參數（`GET /api/v1/records`）

| 參數 | 值 | 語意 |
|---|---|---|
| `categoryScope` | 只接受 `direct`，必須搭配 `categoryId` | 只含直接記在該分類上的，不含子類 |
| `merchant` | 1–120 字，正規化後不得為空 | `normalizedName(t.merchant) = normalizedName(:value)` |
| `noMerchant` | 只接受 `1` | `normalizedName(t.merchant) IS NULL OR = ''` |
| `title` | 1–120 字，正規化後不得為空 | `normalizedName(t.title) = normalizedName(:value)` |

一律為參數化比對，不經 `LIKE`，`%`、`_`、`&`、`+` 按字面處理（URL 編碼由 `URLSearchParams` 負責）。

**回 422 `FILTER_INVALID`**：同一參數重複出現；`categoryScope` 沒有 `categoryId` 或值不是 `direct`；`merchant` 與 `noMerchant` 並用；值不符上表。依第 10.1 節，N01 不新增 `uncategorized`；現有階段 1 契約與兩個拒絕情境待同步刪除，不另擴充收入的未分類搜尋。
**不報錯但結果為空**：新條件與 `recordType=debt` 並用（與既有 `categoryId`＋往來一致：往來不受這些條件影響，直接排除）。新條件與 `q` 並用時同時成立（AND）。

**套用路徑**（全部要改，缺一條就會造成合計與列表不符）：

1. SQL 排序鍵 `recordPageKeys`：交易與退款（退款看 JOIN 的原交易 `t`）都加 predicate。
2. Prisma 合計／每日資料：`categoryScope` 直接寫成 Prisma 條件；商家／項目／未填商家因需 `btrim` 正規化，先以共用 SQL 片段查出本帳本符合的交易 ID（**不限日期**，因為退款的原消費可能在範圍外），再以 `id: { in: ids }` 併入 `transactionFilter`，交易與退款兩邊自動同步。**預查必須移入既有 `prisma.$transaction(..., { isolationLevel: "RepeatableRead" })`，使用同一個 client，與排序鍵、合計、明細及每日資料共用快照**；不能先用全域 prisma 預查再進交易。多個新條件以 AND 組合；有啟用預查但得到空 ID 陣列時必須是零筆，不能省略篩選變成全部。
3. cursor scope：`recordScope` 已雜湊所有非 cursor／limit 參數，新參數自動納入；`returnTo` 由前端保證不送入 API（測試驗證）。

ID 預查的風險：單一商家長期累積數千筆時參數很多。階段 2 就依第 4 節量測 5,000 筆交易帳本；超過門檻先停下回報是否改用 SQL 合計，不能先擴寫下一階段。這是過渡方案，不宣稱可承受未量測的無限歷史筆數。

### 2.2 `RecordsPage` 新增 `counts`（必填）

```yaml
counts:
  expense: 消費交易數（expense＋split_payment＋paid_by_other，不含退款）
  income:  收入交易數
  refund:  退款列數（含 selfAmount=0）
  debt:    往來列數
```

`count`、`totals` 語意不變，且 `count = expense + income + refund + debt`（BDD 驗證）。資料來自既有 groupBy／aggregate，不增加查詢。

### 2.3 新增 `GET /api/v1/analysis/month`

參數：`month=YYYY-MM`（省略時為伺服器台北本月）、`groups=category,merchant,title`（逗號分隔子集，省略時全部；總覽用 `category`）。錯誤：月份格式錯或 `groups` 含未知值 → 422 `RANGE_INVALID`（沿用分析既有代碼）。

```yaml
MonthlySpending:
  month: "2026-11"
  asOf: "2026-11-15"                 # 伺服器台北今天，比較與「未來日期」判定的唯一基準
  monthState: past | current | future
  monthPeriod: { from: "2026-11-01", to: "2026-11-30" }
  includesFutureDated: true          # 整月含 asOf 之後的消費或退款
  totals: SpendingTotals             # 整月；expense 必須等於總覽同月 totals.expense
  comparison:                        # future 時為 null
    basis: full_month | month_to_date
    current:  { from, to, totals: SpendingTotals }
    previous: { month, from, to, totals: SpendingTotals }
    difference: -1234                # current.expense − previous.expense
    changePercent: 16 | null         # 只有 previous.expense > 0
    previousState: positive | zero | negative | no_records
  shareAvailable: { category, merchant, title }   # 依規格 3.5，只回傳有要求的 groups
  groups:
    category: [SpendingGroup]   # 只在 groups 要求時出現
    merchant: [SpendingGroup]
    title:    [SpendingGroup]

SpendingTotals: { grossExpense, refunds, expense, expenseCount, refundCount }

SpendingGroup:
  key: "category:<uuid>" | "category:<uuid>:direct" | "merchant:value:<正規化值>" | "merchant:missing" | "title:value:<正規化值>"
  label: 顯示名稱
  filter: { categoryId?, categoryScope?, merchant?, noMerchant?, title? }   # 可直接轉成 /records 查詢
  month: SpendingTotals
  comparisonCurrent: number | null    # 比較期間淨額；future 為 null
  comparisonPrevious: number | null
  difference: number | null
  inSelectedMonth: boolean            # 整月有消費或退款事件（含淨額 0／負）
  previousOnly: boolean               # 整月無事件、只有上期有
  share: number | null                # 0–100 整數；不可用時 null
  children: [SpendingGroup]           # 只有分類、且確實用到子類時；含「大類（未細分）」
```

- 整月 `totals` 與分組：`monthPeriod` 內全部已記帳資料，含 `asOf` 之後的日期。
- 比較：`current`／`previous` 各自依規格 3.4 期間獨立加總；`difference` 不使用整月值。
- 分組集合：整月分組 ∪ 上期比較期間分組；只出現在本期同期以外（例如只在 11/20）的組本來就屬於整月，不會被漏掉。
- 下鑽網址由前端組合：整月＝`month`＋`recordType=expense`＋`filter`；比較＝`from`／`to`＋`recordType=expense`＋`filter`。`filter` 由伺服器產生，避免前端自行拼條件造成不一致。
- `label`：所選月最近一筆寫法 → 否則上期比較期間 → 否則退款原消費；去除同一六字元集合的前後空白，保留大小寫及內部空白；同日依 `created_at DESC, id DESC`。分類名稱沿用現有顯示（含封存）。顯示名稱的 btrim 與 canonical 的 lower／btrim 共用 SQL 建構器與固定字元集合，不在 JS 加一份不同集合的 trim，不改寫儲存值。
- 回傳完整分組、伺服器預設依整月淨額排序；前端負責三種排序與收合，不截斷。
- 空商家使用 `merchant:missing`，真實名稱 `none`／`missing` 分別是 `merchant:value:none`／`merchant:value:missing`，不得與保留值撞鍵；標籤與網址選擇值不充當 key。

### 2.4 既有 `GET /api/v1/analysis`

既有數值與欄位語意不變，僅新增 `asOf`（契約選填，向下相容）。趨勢模式的「月份尚未結束」判定使用這個伺服器日期，不再用瀏覽器時間。若遇到舊回應沒有 `asOf`，不呈現需依今天判定的增減結論，不以瀏覽器日期猜測；其他趨勢數字照常可讀。

### 2.5 SQL 正規化片段

```sql
lower(btrim(col, :trim_chars))
```

上式為概念 SQL：`:trim_chars` 是固定的六字元集合（U+0020、U+0009、U+000D、U+000A、U+3000、U+00A0），透過 Prisma SQL 參數綁定傳入，不是 PostgreSQL 原生的冒號參數語法。`btrim` 的第二參數是可去除的字元集合，因此不必維護另一套正規表示式。資料欄位只能由程式內的白名單／固定 SQL 片段選擇，名稱與查詢值不以字串插值組成 SQL。

`NULL` 保持 `NULL`；空字串與全空白商家一律視為未填。SQL 回傳的 canonical 值供 domain 直接作為分組鍵，domain 不再 trim／lower；精確篩選用 `= normalizedName($param)`，兩者引用同一個 TypeScript 函式產生。若後續採 SQL GROUP BY，也必須引用同一運算式。實作時以真實資料庫 BDD 驗證六種字元的單獨／混合前後空白、內部空白不變、大小寫、空值及保留字名稱，不只做 JS 單元測試。

## 3. 前端行為

### 3.1 分析頁網址（`src/lib/analysis-url.ts`）

| 網址 | 結果 |
|---|---|
| `/analysis` | 單月去向、伺服器本月；收到有效回應後以 `replaceState` 補上明確 `month`，下鑽前的 returnTo 必須包含該月份，避免跨月返回時換成另一個月 |
| `?month=2026-10&by=merchant&sort=increase&all=1` | 單月去向；by 預設 category，sort 預設 amount，all 只接受 `1` |
| `?fromMonth=…&toMonth=…` 或 `?view=trend` | 趨勢模式（舊連結不變）；忽略 month／by／sort／all 並自網址清除 |
| 非法 by／sort／all／view 等呈現選項 | 只修正該選項並 `replaceState`，保留合法日期；不得因此換月 |
| 非法 month／fromMonth／toMonth、反向或超出既有上限的期間，或日期參數重複 | 單月顯示「分析期間不正確」，趨勢沿用「統計範圍不正確」；兩者提供可執行的「回本月」「重設近 6 個月」；不發出替代期間的資料請求、不顯示舊資料為該期間；使用者重設後才更新網址與載入 |
| `sort=increase` 用在未來月份 | 改為 amount |

- 切模式、切月、切 by／sort、展開全部都以 `replaceState` 更新網址；在單月與趨勢間切換時，不帶對方的參數。
- 主導覽「分析」：沿用 F07 的重新開始模式（`onNavigate` 標記＋以 `bfcacheId:restartVersion` 為 key 重建），確保 Activity 保留的舊狀態不會寫回網址。
- records 與 analysis 的重設訊號獨立；從紀錄「‹ 花費分析」返回不是主導覽重設，應還原 returnTo 的明確月份與狀態。未存確認被取消時，不留下重設訊號。
- 切月／切模式：以請求鍵比對資料，新資料回來前顯示 Skeleton；延遲回來的舊回應以 `cancelled`／請求鍵丟棄。`ledger:updated` 重新載入。
- 桌機前 8 列、Compact（沿用現有 CSS 斷點）前 3 列；只計頂層列；「顯示全部 N 組（含上期 K 組）」／「收合」；`all=1` 寫入網址。
- 增減以「同期多 NT$ …」「同期少 NT$ …」文字與 +／− 表達；模式與排序用 Mantine `SegmentedControl`（radio 語意），展開用 `aria-expanded`。

### 3.2 紀錄頁

- `records/page.tsx` 讀取並初步驗證新參數與 `returnTo`；狀態放在 `Workspace`，主導覽重新開始時（props 清空）一併消失，F07 既有機制自動涵蓋。
- `requestKey`（送 API、決定分頁暫存）包含新條件、**不含 returnTo**；`pageUrl`（網址與明細 from）同時包含兩者，因此「紀錄 → 明細 → 紀錄」可還原。
- 條件標籤：「商家：全聯」「未填商家」「項目：咖啡」「餐飲（未細分）」，各自可移除；移除後以新條件重算，returnTo 保留。
- 「‹ 花費分析」只在 `parseAnalysisReturn(returnTo)` 通過時顯示，位置與尺寸沿用 F07 明細返回連結（≥ 44px）。
- 新條件不放進篩選面板的下拉選單（只能從分析帶入或手改網址），避免擴大本次 UI 範圍。
- 筆數依 P4：支出結果有退款時顯示完整條件的消費／退款分項，混合列表維持總筆數，不把目前一頁的列數當成完整分項。

### 3.3 總覽

「支出與預算」之後新增「花在哪裡」：獨立請求（P3）、同高度 Skeleton、自己的錯誤與重試；前三個大類（只取 `inSelectedMonth`）；整月只有退款或淨額 0 時顯示說明＋「查看花費分析 →」。

## 4. 效能量測（階段 2 篩選、階段 3 聚合）

僅在專用隔離測試資料庫以腳本建立三種規模，記錄 Node／資料庫版本、啟動模式、機器與資料量。每個案例先記錄冷啟動請求，再暖身 5 次（不計入），以相同條件循序量 20 次；p95 用排序後第 19 筆，p50 取中間兩筆平均。記錄伺服器處理時間、客戶端總延遲，以及 JSON 原始／gzip 大小；不得同時跑其他整套測試或把 Next 首次編譯混入暖機數字：

| 規模 | 每月交易 | 不同項目名 | 不同商家 | 退款 |
|---|---|---|---|---|
| S | 60 | 50 | 30 | 2 |
| M | 300 | 250 | 120 | 15 |
| L | 1,500 | 1,200 | 500 | 80 |

另以累積 5,000 筆、單一商家 2,000 筆的帳本量測紀錄精確篩選（第 2.1 節 ID 預查），在階段 2 停止點就交付，不能等聚合 API 完成後才發現此方案不適用。

停止門檻（本機）：M 規模 p95 > 300 ms，或 L 規模 p95 > 800 ms、gzip > 80 KB，或紀錄商家篩選 p95 > 400 ms。超過即停止並回報方案（索引、SQL 合計、分段載入對「顯示全部」的影響），**不默默截斷**。不加索引，除非量測證明需要且另行核准。總覽 `groups=category` 另量測，與現有總覽請求時間並列。

時間門檻採上列暖機後的伺服器處理時間；冷啟動與客戶端總延遲另外列出，不能混用數字。這些是本機方案篩選門檻，不是正式環境 SLA；固定環境後不得以刪掉慢樣本、反覆重跑挑最快結果或臨時改門檻宣告通過。

## 5. 測試清單

### 5.1 單元（Vitest）

| 檔案 | 重點 |
|---|---|
| `spending-periods.test.ts` | 已過完月份比整月；11/15 → 10/1–10/15；3/31 → 2/28；閏年 3/31 → 2/29；1/15 → 12/1–12/15（跨年）；5/31 → 4/30；未來月份無比較；台北 11/30 23:59 與 12/1 00:00 |
| `monthly-spending.test.ts` | 三種分組加總＝月淨額、消費筆數加總＝月消費筆數；子類與未細分不重複；跨月退款列；只有上期的組；未來日期進整月不進同期；previousState 四種；占比規則（負組、淨額 ≤ 0）；label tie-break |
| `spending-sort.test.ts` | 本月組在前、上期組在後；金額／筆數／增加最多；穩定鍵；退款負淨額列不被擠出前 3／8 列 |
| `analysis-url.test.ts` | 第 3.1 節每一列，含混合參數與舊連結 |
| `detail-return.test.ts`（擴充） | `parseAnalysisReturn` 只收 `/analysis` 與白名單參數；拒絕 `//`、反斜線、控制字元、外站、其他路徑；既有 from 測試不變 |

### 5.2 後端 BDD（新增／修改情境）

- `所有紀錄搜尋.feature`：四個新參數各自正反例；字面 `%`、`_`、`&`、`+`；六種前後空白（含混合）與大小寫、內部空白不合併；空商家與真實 `none`／`missing` 不合組；同名收入不進 `recordType=expense`；跨月退款與 `selfAmount=0` 退款；超過 50 筆跨頁且 cursor 不跨條件沿用；`counts` 各項與 `count` 相加相等；每一種 422 組合；往來排除；預查空 ID 結果為零、同一快照讀取。必須斷言新精確條件下的 `days` 逐日金額及其加總，不能只比對 items／totals。
- `分析.feature` 新增「單月去向」Rule 群（以 `/api/test/clock` 固定 2026-11-15）：對應規格 7.1 第 1–13 項；每種分組的必要邊界列，以其 `filter` 查 `/records` 核對淨額、`counts.expense`、`counts.refund`，不能只任選一個正常列而漏掉空值／未細分／退款；整月與比較兩種期間各自核對；他人帳本隔離。
- `本月總覽.feature`：同月 `totals.expense` 與 `/analysis/month` 一致（含負淨額月份）。
- 既有趨勢情境不改。

時鐘在 `server/clock.ts` 的 process-local globalThis，不存於資料庫。HTTP BDD／瀏覽器驗證必須 PUT 到被測 Next 伺服器並 GET 確認，情境結束／失敗時 DELETE 還原；既有 backend Before 也會重設，設定時間須在該情境內進行。若有直接呼叫 server 函式的測試，須在該測試程序使用 `setTestNow/resetTestNow`，不能假設 HTTP 設定會跨程序生效。共用同一時鐘的案例不得平行執行；純 domain 單元測試直接傳入固定日期。

### 5.3 前端 BDD／Playwright

- `所有紀錄與分析頁.feature`：**改寫**「分析頁預設顯示最近 6 個月」為「無參數為本月單月去向」；新增「舊 fromMonth／toMonth 連結仍為趨勢」「網址保存並還原模式／月份／彙總依據／排序／顯示全部」「8／3 列與展開收合」「商家列 → 條件標籤 → 明細 → 返回紀錄 → ‹ 花費分析 → 原狀態」「同期比較下鑽 from／to 與 returnTo 分開」「趨勢結束月份為本月時顯示月份尚未結束」「空月份、只有退款、上期無紀錄、載入失敗、切月慢回」。
- `總覽頁.feature`：「花在哪裡」前三類、切到 10 月、區塊失敗時月支出與預算仍在。
- `明細返回.feature`：帶 returnTo 時的同頁／相同 queryKey 第 2 頁情境；主導覽清除新條件與 returnTo。
- 補充呈現選項容錯與非法日期提示／重設；無參數載入後補明確月份、跨月返回仍留原月份；瀏覽器日期／時區與伺服器不同時以伺服器為準；records／analysis 重設互不影響。改寫舊預設情境後，另保留「明確切到近 6 個月趨勢」的既有功能回歸。
- 驗證腳本（`tests/verification/`，比照 F06／F07）：320／390／820／1024／1440 寬度無水平溢位、長名稱、大金額；Light／Dark 兩種配色截圖；鍵盤操作與 44px 觸控目標。

### 5.4 回歸

`npm run verify`（lint、typecheck、unit、backend、frontend）全綠；`test:verification` 中 records、detail-return、shortcut-source 全綠。F06 來源篩選與新條件並用一案。最後由使用者在 iPhone Safari／安裝版確認。

## 6. 實作順序與停止點

每個階段結束都停下，回報變更、測試輸出與偏差，經核准才進下一階段。**階段 4 已完成，待第 21 節複查；階段 5 尚未放行。**

現行停止點以第 20 節為準；第 18／19 節保留當時收尾與待複查紀錄，不代表現行仍待修。

| 階段 | 內容 | 完成條件 | 停止點回報 |
|---|---|---|---|
| 1 契約與規格 | OpenAPI（records 參數、`counts`、`/analysis/month`、`asOf`）、`gen:api` 生成型別；第 5.2／5.3 節的 feature、DSL 與可執行步驟定義（先為紅燈） | `check:specs`、typecheck 通過；新情境因真實缺功能而失敗，不是未定義步驟／刻意 throw／skip／假斷言 | 契約與情境 diff；按功能列出的預期 RED 清單與實際失敗證據，不修改業務程式讓它變綠 |
| 2 紀錄精確篩選（後端＋條件標籤） | `spending-filters.ts`、records-search／page-keys、`counts`；紀錄頁新條件狀態與標籤（尚無 returnTo） | 5.2 紀錄情境、既有紀錄／月曆／退款列／F06／F07 測試全綠；ID 預查量測未超門檻 | 測試輸出；5,000／2,000 筆資料的精確篩選量測 |
| 3 單月聚合 API | periods／monthly-spending domain、server、route；舊 analysis route 補 asOf；量測腳本 | 5.1 domain 測試、5.2 分析與總覽一致情境全綠；第 4 節聚合量測結果 | 量測表；若超過門檻在此停下 |
| 4 分析頁 | 單月去向元件、網址模組、主導覽重新開始、趨勢文案；紀錄頁 returnTo 與返回連結 | 5.3 分析與返回情境、5.1 前端單元全綠；寬度／配色截圖 | 截圖與測試輸出 |
| 5 總覽入口與收尾 | 總覽「花在哪裡」；全套回歸 | `npm run verify`＋verification 全綠 | 全套結果；請使用者以 iPhone 驗收 |

階段 1 的 RED 必須是可觀測的真實差異，例如新 endpoint 尚未存在、回應缺 `counts`、精確條件尚未套用、預設仍為舊趨勢。契約新增必填欄位可能使舊情境的回應契約驗證暫時變紅，須列為階段 2 待關閉的已知 RED；不能宣稱整套全綠，也不能回填假的 production counts、放寬契約或使用 `any` 來掩蓋。必要的測試 fixture／生成型別可隨契約調整；若 typecheck 仍需業務改動才能通過，停下提出具體阻塞，不自行跨入階段 2。

## 7. 已知風險

1. **Activity 與網址**：分析頁目前沒有重新開始機制；同頁參數切換若被 Activity 保留，可能把舊月份寫回網址。以 F07 已驗證的同一模式處理，並以「主導覽 → 分析」「同頁不同參數」兩案測試。
2. **ID 預查**的大量參數（第 2.1、4 節）。
3. **伺服器與瀏覽器日期**：單月預設月份、比較、「月份尚未結束」都以回應中的 `asOf` 判定；測試時鐘固定在伺服器，瀏覽器時間不參與。
4. **既有測試文字與契約**：P4 依支出／混合列表分流，文字斷言按新語意調整；必填 counts 的契約 RED 必須明列，不能把預期未完成誤報為通過。
5. 名稱 `lower()` 依資料庫排序規則，中文不受影響；英文大小寫由 BDD 實測確認。

## 8. 技術計畫複查與核准（2026-11-15）

已核對規格第 9 節、實際 records 的 SQL 分頁鍵／Prisma 聚合與 RepeatableRead 交易、伺服器測試時鐘及 BDD hooks、現有預設近 6 個月的前端 Rule。這次僅做文件與原始碼審查，沒有執行 SQL／效能測試，沒有啟動或驗收 N01 新功能。

複查結論：採用既有架構與五階段順序，P1–P3 採上表方案，P4 限定支出結果，P5 將日期錯誤與呈現選項分開。已直接修訂本文，並補足：

1. ID 預查與所有查詢共用同一 RepeatableRead 快照，空 ID 不得退化成全選。
2. 真實商家 `none`／`missing` 與空商家採不相撞的 key；SQL 統一定義正規化，domain 直接使用 canonical 值。
3. 無參數解析後補明確月份；返回分析與主導覽重設、records 的重設訊號分開。
4. 舊 analysis route 的 asOf 實作、測試時鐘作用程序與還原、呈現／日期錯誤測試均納入。
5. 階段 2 先量測 ID 預查；效能數字固定冷啟動／暖機／樣本算法；階段 1 交付真實 RED 證據並停止。

下一步只執行階段 1，交付契約、生成型別、feature／DSL／步驟、規格檢查與 RED 清單供複查；不提前實作查詢、API 或新畫面。

查核依據：[PostgreSQL 字串函式（btrim／lower）](https://www.postgresql.org/docs/current/functions-string.html)、[交易隔離與 Repeatable Read](https://www.postgresql.org/docs/current/transaction-iso.html)。文件中的 SQL 與隔離語意由官方文件支持，專案的實際查詢結果仍須於實作階段以測試資料庫驗證。

## 9. 階段 1 契約與規格紀錄（2026-11-15，待複查）

本輪只改契約、生成型別、feature／DSL 與測試步驟；**沒有修改任何業務程式（src/server、src/app、src/components、src/lib、src/domain）**。停在此處等待複查，未進入階段 2。

### 9.1 變更

| 類別 | 檔案 | 內容 |
|---|---|---|
| 契約 | `specs/truth/contracts/groups/總覽與查詢.yaml` | records 新增 `uncategorized`、`categoryScope`、`merchant`、`noMerchant`、`title` 參數與 422 規則說明；新增 `getMonthlySpending`（`/analysis/month`，`month`、`groups`） |
| 契約 | `specs/truth/contracts/components/schemas/總覽與查詢.yaml` | `RecordsFilter` 補新條件；`RecordsPage.counts`（必填）；`Analysis.asOf`（選填）；新增 `RecordsCounts`、`SpendingFilter`、`SpendingTotals`、`SpendingPeriod`、`SpendingComparison`、`SpendingGroup`、`MonthlySpending` |
| 契約 | `specs/truth/contracts/openapi.yaml` | 掛上 `/analysis/month` 與上述 schema |
| 生成型別 | `src/contracts/api.ts` | `npm run gen:api` 重新產生（未手改） |
| 後端 feature | `specs/truth/features/backend/總覽與查詢/分析.feature`、`所有紀錄搜尋.feature`、`本月總覽.feature` | 新增 `@N01` Rule（見 9.3） |
| 後端 DSL／步驟 | `…/backend/總覽與查詢/dsl.md`；`tests/e2e/backend/steps/總覽與查詢.花費去向.steps.ts`（新）；`總覽與查詢.steps.ts`（搜尋條件表加 `商家`／`項目`／`未填商家`／`未分類`／`分類範圍`，記錄查詢網址） | |
| 前端 feature | `…/frontend/總覽與查詢/所有紀錄與分析頁.feature`、`總覽頁.feature`、`…/收支/明細返回.feature` | 改寫 D1 舊預設 Rule，新增 `@N01` Rule |
| 前端 DSL／步驟 | `…/frontend/總覽與查詢/dsl.md`（含 UI 可存取名稱契約）；`tests/e2e/frontend/steps/總覽與查詢.花費去向.steps.ts`（新）；`總覽與查詢.steps.ts`（`帳本有以下收支` 支援 `商家` 欄） | |
| 共用 | `tests/e2e/shared/parse.ts` | `decodeEscapes`：以 ASCII `{U+3000}` 寫法表達不可見字元 |

### 9.2 本輪定稿的細節（請一併複查）

1. **顯示名稱**：商家／項目的 `label` 取「去除同一組前後空白、保留大小寫與內部空白」的寫法，不顯示前後空白；身分仍以 `key` 為準。
2. **分組鍵格式**：`category:<id>`、`category:none`、`category:<id>:direct`、`merchant:value:<正規化值>`、`merchant:missing`、`title:value:<正規化值>`；真實商家 `none`／`missing` 已有 BDD 覆蓋，當時 endpoint 尚未存在，尚不能稱為實作已通過。第 10 節決定移除 N01 的 `category:none`。
3. **`groups` 參數**：重複模式、空值或未知值為 422 `RANGE_INVALID`；`shareAvailable` 只回傳有要求的模式。
4. **UI 可存取名稱**：前端 DSL 新增一張表（分析模式／彙總依據／排序為 radiogroup、`region "花在哪裡"`、`返回花費分析` 等），步驟依此定位，實作須提供。
5. **期間錯誤文案分流**：單月月份錯誤用計畫的「分析期間不正確」；趨勢起訖顛倒沿用既有已驗收文案「統計範圍不正確」，兩者都要有「回本月」「重設近 6 個月」且不送出資料請求。若要統一成同一句，需改既有情境。
6. **不可見字元寫法**：Gherkin 表格會去除儲存格前後空白，也曾發生跳脫字元被轉成實際字元；改用 `{U+XXXX}`，檔案中不含任何實際的全形空格、不換行空格或 Tab（已掃描確認）。

### 9.3 待決定：資料庫不允許未分類支出

`transactions` 有 `ck_transactions_expense_category CHECK (kind = 'income' OR category_id IS NOT NULL)`：一般支出、代墊付款、他人代付都必有分類，分類只能封存不能刪除。因此規格 D5 的「未分類」花費列在實際資料中不會出現。直接寫資料庫造出未分類支出的情境會被限制拒絕，屬於不可能變綠的假 RED，已移除。

目前處理：契約仍保留 `uncategorized` 參數與 `category:none` 鍵（防禦用），參數格式錯誤的兩個 422 情境保留；沒有「未分類」金額的情境。**建議**：在 N01 移除「未分類」下鑽與 `uncategorized` 參數，只保留趨勢既有的防禦文字；或保留防禦性參數但不列入驗收。D5 的「大類（未細分）」不受影響，已有情境。

### 9.4 RED 證據

證據檔：`test-results/n01-backend-full.json`（後端整套）、`test-results/n01-frontend-red2.json`（前端 `@N01`）。本輪沒有任何 undefined、ambiguous 或 pending 步驟，也沒有 skip、刻意 throw 或假斷言。

**後端整套**（全部 429 個情境；`@N01` 65 個）：

| 結果 | 數量 | 說明 |
|---|---|---|
| `@N01` 失敗 | 63 | `/analysis/month` 404：30；精確條件被忽略（列出不該出現的紀錄、合計不符或「應無結果」卻有結果）：19；應 422 卻回 200：11；`counts` 缺少：2；`Analysis.asOf` 缺少：1 |
| `@N01` 通過 | 2 | 回歸防護：「未帶分類範圍時大類仍包含子類別」、精確條件的他人帳本隔離；現有行為本來就應如此 |
| 既有通過 | 362 | |
| 既有失敗 | 2 | 都在 `After` hook 清理暫存檔時 Windows `EPERM`，不是斷言失敗；單獨重跑 3／3 通過（`test-results/n01-backend-eperm-rerun.log`） |

主要 RED 對照：

| 功能缺口 | 代表情境的實際失敗 |
|---|---|
| 新 endpoint 不存在 | 「花費去向應成功（404）」 |
| `counts` 未提供 | 「搜尋結果 counts 不符」（回應無 counts） |
| 精確條件未套用 | 商家「全聯」列出全部月份紀錄；「全」不應模糊比對卻有結果；往來＋商家仍列出往來 |
| 參數驗證未實作 | 11 種重複／互斥／空白值皆回 200 |
| `Analysis.asOf` 未提供 | 「GET /analysis 的 asOf 不符」 |

**前端 `@N01`**（36 個）：31 失敗、5 通過、0 逾時。失敗皆為功能不存在：沒有送出 `GET /analysis/month`、缺少 `分析模式` 等 radiogroup、沒有「月份尚未結束」、紀錄頁沒有「商家：…」條件標籤與「返回花費分析」、總覽沒有「花在哪裡」區塊等。5 個通過為防護情境：4 個不合法 returnTo 不顯示返回連結（成對的「有效目標顯示返回連結」為 RED），以及「不限類型的列表維持總筆數」（P4 不得過度套用）。

第一次前端執行另有 2 個逾時、2 個「功能不存在所以檢查不到」的空洞通過；已改為先以 `expect` 指明缺少的控制項，並補強「主導覽清除條件」「總覽省略區塊」的前置斷言，第二次執行即為上表結果。

### 9.5 其他檢查

- `npm run check:specs`：後端 31 個 feature／401 個情境、前端 21 個 feature／314 個情境。`npx bddgen`：無缺少或重複步驟。
- `npm run typecheck`、`npm run lint`：通過。必填 `counts` 沒有造成型別錯誤（伺服器回應未綁生成型別），所以這部分的 RED 只出現在 BDD，不在 typecheck。
- **未跑前端整套**，只跑 `@N01`；既有前端情境只有被改寫的 D1 預設 Rule 受影響（已列入 `@N01`）。
- **單元測試環境異常（實作輪回報，原因未確認）**：當時 `npm run test:unit` 的 24 個檔案都在 vitest 的 `describe` 內丟出 `Cannot read properties of undefined (reading 'config')`，任何測試都還沒執行。`tests/domain/ledger-totals.test.ts` 的匯入只有 `vitest` 與未修改的 `src/domain/ledger-totals.ts`；`node_modules`（vitest 5.0.5、vite 8.3.5）與 `vitest.config.ts` 都早於本輪。換 `--pool=threads`、`--configLoader runner` 都相同。這些不足以證明根因與本輪無關；第 10 節獨立重跑為 24 檔／300 項全過，當下已無此阻塞，但根因仍未知。
- 已延後：第 5.1 節單元測試屬階段 3／4；第 5.3 節 `tests/verification/` 的寬度、配色截圖腳本需要實際畫面，排到階段 4。
- 清理：各次執行的隔離資料庫已由 runner 刪除；最後一次 runner 因 Windows 檔案鎖留下的 `.next-verify-43aebc23` 已手動刪除；`tsconfig.json`、`next-env.d.ts` 已確認還原。

### 9.6 下一個停止點

請複查契約、情境與 9.2、9.3 兩節。9.3 決定後若要移除 `uncategorized`，只需改契約與兩個 422 情境。核准後才開始階段 2（紀錄精確篩選與 ID 預查量測）。

## 10. 階段 1 獨立複查（2026-11-15）

**結論：交付範圍大致正確，但有兩項會在實作完成後仍阻止測試變綠的步驟錯誤，以及測試漏驗與生成產物不同步，階段 1 尚未核准，不進階段 2。** 本輪僅改本計畫、N01 產品規格與 PRODUCT_DECISIONS 三份 Markdown；未修改契約、specs、生成型別、測試程式或業務程式。

### 10.1 三點決策

1. **D5 修訂：N01 移除「未分類」支出下鑽、`uncategorized` 參數與 `category:none` 新分組鍵，保留大類未細分。** 已核對 `prisma/migrations/20261028164245_ledger_schema/migration.sql:608` 的 `CHECK (kind = 'income' OR category_id IS NOT NULL)`，以及分類外鍵 NoAction；現有合法消費與其退款不會產生此組。不要放寬資料庫限制或製造不合法資料。收入的未分類查詢不屬 N01。既有趨勢防禦文案保持。下一輪需同步兩份契約片段、生成型別、DSL／舊步驟中的新增條件映射與兩個拒絕情境，不能只刪 feature 表格兩列。
2. **期間錯誤可保留兩種文案**：單月「分析期間不正確」、趨勢「統計範圍不正確」，兩者都提供「回本月」「重設近 6 個月」，由使用者選擇後才載入替代期間。無須為文案統一改寫既有驗收；操作與資料政策保持一致。
3. **9.2 的其他細節接受**：label 去指定六種前後空白、保留大小寫與內部空白；canonical key、空商家命名空間與 groups 子集驗證採現有方案。可存取名稱契約保留，但測試必須操作 Mantine 的實際 label，不能要求隱藏 radio 有觸控尺寸。分組鍵未撞鍵目前只是已寫好驗收，需待階段 3 真實通過才稱已驗證。

### 10.2 需先補正的發現

| 編號／優先級 | 具體位置與證據 | 問題與影響 | 補正方式／成本 |
|---|---|---|---|
| R1／P1 | `tests/e2e/backend/steps/總覽與查詢.steps.ts:534` 的「搜尋結果的合計」步驟；`所有紀錄搜尋.feature:383` 的 55 筆情境 | 步驟由目前頁 items 收集 ID，再以這些 ID 查 SQL 重算，卻與完整條件 totals 比較。55×10 元的正確回應是 totals 550、第一頁 50 筆只有 500；缺 counts 的第一個 RED 目前遮住了這個後續錯誤。不能把它歸為業務尚未實作。 | 增加完整結果／全頁的權威重算（或專用分頁合計步驟），保持既有單頁驗證；不能刪除 550 斷言或把 API 合計降成一頁。用受控完整 totals 550／本頁 500 的 fixture 驗證測試邏輯。低至中 |
| R2／P1 | `tests/e2e/frontend/steps/總覽與查詢.花費去向.steps.ts:67`、`:414`；已安裝 `@mantine/core/esm/components/SegmentedControl/SegmentedControl.mjs:73` 與 `styles/SegmentedControl.css:166` | Mantine 的 input 與 `label[for]` 是兄弟節點，input 寬高 0 且 opacity 0。`toBeVisible()`／直接 click radio 會失敗；`closest('label')` 找不到兄弟 label，44px 量測也會讀到 0×0。這會讓正確的元件庫實作仍測不過。 | 用 radio 的 `labels`／for 關聯找到實際 label，點選及量測 label，checked 斷言仍檢查 input；以已安裝 Mantine 實際 DOM 做正反驗證，勿以 force click 掩蓋。低 |
| R3／P2 | 同一前端步驟檔 `:379`，非法期間「沒有送出請求」 | 目前只計已完成的 apiResponses；已送出但中止／尚未完成的請求不在陣列中，會造成假通過。 | 在 goto 前開始追蹤 request 事件，按 `/api/v1/analysis` 與 `/api/v1/analysis/month` 精確路徑計數；用會送出後中止的負向案例確認能抓到，再保留無摘要斷言。低 |
| R4／P2 | `所有紀錄搜尋.feature`、`分析.feature` 與新後端步驟 | 新精確條件尚無 `days` 逐日斷言；既有合計步驟也不檢查 days。單月聚合尚缺「未來日期退款不進同期」與 `selfAmount=0` 退款事件的直接驗收；目前只有 records 涵蓋後者。只看第一個 404／缺 counts 無法證明後續覆蓋。 | 階段 1 補最小 feature／DSL／步驟：商家、項目、未填商家、direct 的逐日結果（含跨月退款及排除的干擾資料）；未來退款整月／同期分開；selfAmount=0 的月分組退款筆數、事件旗標與下鑽。用明確日期、金額、筆數斷言，後續階段再轉綠。中 |
| R5／P3 | `src/contracts/api.ts:1980` 與 schema `總覽與查詢.yaml:609` | 重新生成到獨立檔案後不相同；唯一內容差異是 label 已在契約改為去前後空白，但生成型別註解仍是舊的「原始寫法」。沒有型別形狀差異，仍不符合生成產物同步的交付要求。 | D5 契約／說明定稿後再執行 gen:api，與乾淨生成結果逐位元組比對。低 |

R1／R2 為原始碼及已安裝元件實作可確認的測試錯誤；本輪未啟動新畫面，不宣稱已用 N01 真實 UI 重現。R3 為可確認的觀察方式缺口，R4 為已核准範圍的覆蓋缺口。修測試不代表可以提前修改業務實作。

### 10.3 本輪獨立驗證與限制

- `npm run test:unit`：**24 檔、300 項通過**；Vitest 先前的 config 異常未重現，根因未確認，不改套件或設定。
- `npm run check:specs`：後端 31 feature／401 scenario 或 outline、前端 21／314，通過；這個數字不包含 outline 展開後的全部案例數。
- `node node_modules/playwright-bdd/dist/cli/index.js`：生成通過，無未定義／重複步驟；型別檢查、ESLint 通過。
- 由目前契約生成到 `test-results/n01-review-api.generated.ts`，與正式生成檔比較發現 R5；本輪未覆寫正式產物。
- 獨立解析原始後端 JSON：N01 63 失敗／2 通過，既有 362 通過／2 失敗；前端 JSON 記錄為 31 失敗／5 通過／0 skipped／0 timeout，與回報相符。這是**既有證據檔核對，不是本輪重跑 BDD**。
- EPERM 的單獨重跑紀錄為 3／3 通過，但同份紀錄仍有 Next 暫存建置目錄清理 EPERM 警告；隔離資料庫已刪除。不能把它記成整套 BDD 已重新全綠或所有檔案鎖根因已解決。
- 本輪沒有重跑整套後端／前端 BDD，沒有執行 ID 預查效能量測、N01 畫面矩陣或 iPhone 實機；寬度／配色截圖留階段 4 合理。

### 10.4 下一輪範圍與停止點

僅收尾階段 1：同步 D5 移除、修 R1–R3、補 R4、最後重新生成以關閉 R5，回報精確變更與相應測試／RED 證據。R1–R3 須有能證明步驟本身有效的正反例，不能只拿現有 UI 尚無功能造成的第一個 RED 當作修正證據。重新跑 check:specs、bddgen、typecheck、lint、unit；適當重跑受影響的 N01 RED（仍以真實缺功能失敗）及被改共用步驟的既有情境。更新情境數，舊 65／36 筆證據保留其當時範圍。

完成後再次停下複查，**階段 2 尚未核准**；不要實作 SQL 精確條件、counts、月聚合 route 或新畫面。

## 11. 階段 1 收尾紀錄（2026-11-15，待複查）

依第 10.4 節範圍。沒有修改業務程式（src/server、src/app、src/components、src/lib、src/domain）；`src/contracts/api.ts` 只由 gen:api 重新產生。

### 11.1 D5 同步

| 位置 | 變更 |
|---|---|
| `contracts/groups/總覽與查詢.yaml` | 移除 `uncategorized` 查詢參數；說明與 422 規則不再提「uncategorized 與 categoryId 並用」 |
| `contracts/components/schemas/總覽與查詢.yaml` | `RecordsFilter`、`SpendingFilter` 移除 `uncategorized`；`SpendingGroup` 移除 `category:none` 鍵與「未分類」label；保留鍵只剩 `missing` |
| `src/contracts/api.ts` | 重新生成，不含 `uncategorized` |
| `所有紀錄搜尋.feature` | 移除兩個拒絕例（`uncategorized=1&categoryId=…`、`uncategorized=yes`），餘 9 例 |
| `tests/e2e/backend/steps/總覽與查詢.steps.ts`、backend `dsl.md` | 移除條件表的 `未分類` 映射與 DSL 說明 |

大類未細分（`category:<id>:direct`、`categoryScope=direct`）不受影響。真實商家 `none` 的情境保留為一般名稱的不撞鍵防護。

### 11.2 R1–R5 補正與步驟本身的正反例

| 編號 | 補正 | 證明步驟有效（不依賴尚未實作的功能） |
|---|---|---|
| R1 | 新增 `tests/e2e/shared/records-pages.ts` `readAllRecordPages`；「搜尋結果的合計」在結果不只一頁（或本身是續頁）時，以該次查詢記下的條件與身分（`memo.lastRecordsQuery`，綁定回應物件）從第一頁讀完再以 DB 重算，並檢查本頁每列都在完整結果中；條件不明時直接失敗，不退回只看本頁。550 斷言未改 | `test-results/n01-r1-fixture.log`：受控 55×10 元（50＋5 頁）—新邏輯 55 列 550＝totals；舊邏輯第一頁 500≠550（會誤判）；伺服器漏一列 540 被抓到；游標不前進在上限失敗 |
| R2 | `support/mantine-controls.ts` 新增 `radioHitTarget`（依 `input.labels`：包覆 label、`for` 兄弟 label，皆無才用本身）與 `chooseMantineRadio`（點 label、以 input 判 checked、不 force）；點選與 44px 量測改用它；DSL 同步 | `test-results/n01-r2-mantine.log`：已安裝 Mantine 9.7.4 SegmentedControl 伺服器渲染 DOM＋官方 CSS—input 0×0、opacity 0、label 為兄弟；舊 `toBeVisible`、舊 click 皆失敗、舊 `closest("label")` 量到 INPUT 0×0；新作法找到 `LABEL for=…`（48×27.7）、點選後 checked、鍵盤 focus＋方向鍵可切換；無 label 的隱藏 radio 反例正確失敗。未 hydrate，React onChange 不在此驗證範圍。預設 label 高 27.7px，實作需自訂樣式才能達 44px |
| R3 | `support/wait.ts` 於 `request` 事件記錄每個已送出的 `/api/v1` 請求（`apiRequests`，頁面未追蹤時拋錯）；步驟先 `settle`，再以精確路徑 `/api/v1/analysis`、`/api/v1/analysis/month` 判斷；追蹤自頁面建立起，早於導覽；DSL 同步 | `test-results/n01-r3-requests.log`：送出後被中止的 `GET /analysis/month`—舊判斷 0 個回應而假通過，新判斷抓到；只送 `/api/v1/settings` 時新舊都通過（路徑精確）；未追蹤頁面報錯 |
| R4 | 後端新增 6 例（僅用既有句型）：`所有紀錄搜尋.feature`「精確條件的每日收支…」4 例（商家、項目、未填商家、分類＋只含直接記在大類；含跨月退款、同日干擾、同名收入、子類別、相似項目）；`分析.feature`「今天之後的退款…不計入同期比較的本期」1 例、「自己分攤為 0 的退款…」1 例（項目／商家／分類列的退款筆數、本月有紀錄、只有上期、下鑽） | 既有「每日收支」步驟本身已有 DB 逐日重算；新例的 RED 為真實缺功能（見 11.3） |
| R5 | D5 定稿後執行 gen:api | `src/contracts/api.ts` 與另行乾淨生成的 `test-results/n01-r5-clean.generated.ts` 以 `cmp` 比對逐位元組相同 |

### 11.3 重跑結果

- 靜態：check:specs 後端 31 feature／**407** 個 scenario 或 outline（原 401＋6）、前端 21／314；bddgen、typecheck、ESLint 通過；單元 24 檔／300 項通過（`test-results/n01-stage1-fix-checks.log`）。
- **後端整套**（`test-results/n01-backend-full-r2.json`、`.summary.txt`）：433 個情境。`@N01` **69** 個（65−2＋6）：67 失敗、2 通過（同 9.4 的兩個防護情境）。新 6 例全部 RED：4 個每日收支例為「每日收支與表格不符」（精確條件被忽略）；2 個月聚合例為 `/analysis/month` 404。55 筆情境仍先停在缺 `counts`，所以 R1 的效果以 11.2 的受控 fixture 證明，不以 BDD 宣稱。既有 363 通過、1 失敗：`帳單上傳與預覽.feature:25` 的 After hook 清理 `test-results/fixtures-files` 時 EPERM，單獨重跑 1／1 通過（`test-results/n01-backend-eperm-rerun-r2.log`）。改過的共用「搜尋結果的合計」步驟（17 處使用）在既有情境全數通過。
- **前端 `@N01`**（`test-results/n01-frontend-red3.json`）：36 個，31 失敗、5 通過、0 逾時，失敗原因仍是畫面功能不存在（例如找不到「分析模式」群組、沒有「分析期間不正確」alert、沒有「回本月」按鈕）；通過的 5 個仍是 4 個非法 returnTo 與混合列表筆數的防護情境。
- **前端既有受影響範圍**（`總覽與查詢/`、`收支/明細返回`，排除 `@N01`）：92／92 通過（`test-results/n01-frontend-existing-affected.json`）。未跑前端整套。
- 第 9.4 節的 65／36 筆數保留為當時範圍。

### 11.4 停止點

請複查 11.1–11.3。**階段 2 尚未核准**；未實作 SQL 精確條件、counts、月聚合 route 或新畫面。

## 12. 階段 1 收尾獨立複查與核准（2026-11-15）

**結論：階段 1 通過，D5 同步與 R1–R5 補正足以進入階段 2，未發現新的阻擋項。** 這是契約、驗收及測試輔助函式的核准，不代表精確篩選、月聚合或新畫面已實作／通過驗收。第 10 節及第 11.4 節保留當時狀態，現行停止點以本節為準。

### 12.1 逐項複查結果

| 項目 | 獨立核對／執行 | 結論與剩餘驗收 |
|---|---|---|
| D5 | 契約、生成型別、後端條件映射／DSL 及拒絕例均不再新增 uncategorized；direct 分類範圍與真實商家 none 防護保留 | 同步完成；不放寬資料庫分類限制 |
| R1 分頁合計 | 核對回應與查詢條件的綁定、沿用身分、從第一頁讀完後 DB 重算及本頁識別核對；獨立執行實際 readAllRecordPages，以 50＋5 筆得到 55／550，舊本頁 500 不符、漏一列為 540，游標循環在上限失敗 | 測試步驟修正核准；完整 55 筆 BDD 仍先卡缺 counts，必須階段 2 完成後實際走到合計與跨頁斷言，不把 fixture 當成該 BDD 已通過 |
| R2 Mantine radio | 以已安裝 Mantine 的 SSR DOM／正式 CSS，獨立呼叫 radioHitTarget／chooseMantineRadio：input 不可見、找到兄弟 LABEL，點選 checked、方向鍵切換均成功；無 label 的隱藏 radio 不會被視為可見目標 | 輔助函式修正核准；本輪量到 label 48×27.6875px，尚未 hydrate，React onChange 與正式畫面的 ≥44px 樣式／狀態更新留階段 4，不修改元件庫預設樣式來假裝新 UI 已驗收 |
| R3 無請求觀察 | 核對 world 建立 page 後即 trackApi；在獨立 Chromium 頁面送出後中止：responses=0、requests=1；僅 settings 不計入分析請求，未追蹤頁面拋錯 | 修正核准；實際非法期間 UI 行為仍由階段 4 BDD 驗收 |
| R4 六個邊界案例 | 核對每日收支四例具排除干擾資料、逐日金額與加總斷言；未來退款整月 900／同期 1200 分開；selfAmount=0 仍有退款筆數、本月事件旗標與下鑽；沿用步驟含 DB 權威重算 | 驗收缺口補齊；現階段的精確條件忽略／endpoint 404 是預期 RED，階段 2／3 再分別轉綠 |
| R5 生成產物 | 由目前契約另生成 test-results/n01-stage1-review.generated.ts，與 src/contracts/api.ts 的 SHA-256 相同 | 逐位元組一致，關閉不同步問題 |

R1–R3 本輪受控驗證輸出：`test-results/n01-stage1-independent-fixtures.log`。直接載入專案現有測試輔助函式，未複製一份修正邏輯來自證，也未修改業務程式。瀏覽器使用本機已安裝的 Chromium，路由皆以受控內容提供，未連接真實帳本或修改資料。

### 12.2 本輪執行與既有證據的區分

本輪獨立執行並通過：

- `npm run test:unit`：24 檔／300 項；未重現先前 Vitest 異常。
- `npm run check:specs`：後端 31 feature／407 scenario 或 outline、前端 21／314。
- `node node_modules/playwright-bdd/dist/cli/index.js`：生成成功。
- `npm run typecheck`、`npm run lint`：通過。
- R1 受控多頁正反例、R2 實際 Mantine SSR DOM 操作／量測、R3 已送出及中止請求觀察，均通過。
- 契約型別另行乾淨生成並逐位元組比對相同。

本輪解析交付的原始 BDD JSON，數字與第 11 節相符：

| 證據檔 | 核對結果 |
|---|---|
| n01-backend-full-r2.json | N01 67 失敗／2 通過；既有 363 通過／1 失敗。既有失敗確在 After 清理 fixtures-files 的 EPERM |
| n01-frontend-red3.json | 31 失敗／5 通過，無 timeout／skipped |
| n01-frontend-existing-affected.json | 92 通過、0 失敗 |
| n01-backend-eperm-rerun-r2.log | 該既有情境單獨重跑 1／1 通過，隔離資料庫已刪除 |

上述 BDD 為**既有證據檔核對，非本輪重跑**；前端整套仍未跑。不要把後端單一 EPERM 重跑說成整套重新全綠，亦不把 N01 預期 RED 說成功能缺陷已修。階段 1 的目標是正確的契約與可執行驗收，不要求尚未實作的功能全綠。

本輪手動變更限三份 Markdown；驗證另外產生暫存型別、BDD 生成產物與受控案例輸出，未修改應用程式、契約或測試來源。受控瀏覽器已關閉；未啟動 Next 或建立測試資料庫。

### 12.3 下一輪僅放行階段 2

依第 2.1、2.2 與第 6 節開始：

1. 共用 SQL 正規化／精確篩選，新增四個條件（categoryScope、merchant、noMerchant、title）；交易與原消費所屬退款、排序鍵、完整合計及 days 同時套用。
2. ID 預查放進同一 client 的 RepeatableRead 交易，與後續讀取共用快照；空 ID 結果為零筆，多條件 AND，退款原交易預查不限日期但必限目前帳本。
3. 回應新增必填 counts，保留 count／totals 語意；前端接新條件狀態、標籤與 P4 支出退款分項。紀錄頁 returnTo／返回分析連結仍留階段 4。
4. 轉綠本階段 records 的 N01 情境，實際走完 55 筆合計、跨頁與 cursor 驗收；重跑受影響的既有紀錄／月曆／退款、F06 來源及 F07 返回／主導覽回歸。屬階段 3／4／5 的新 N01 RED 逐項保留，不以 skip 或放寬斷言消除。
5. 隔離資料庫量測累積 5,000 筆、單商家 2,000 筆的 ID 預查；按第 4 節暖身 5 次／正式 20 次記錄，暖機後伺服器處理時間 p95 >400ms 時停止回報，不擅改合計方案、加索引或截斷資料。

依 AGENTS.md，在撰寫相關 Next 程式前讀 node_modules/next/dist/docs 的對應指南。階段 2 結束交付變更範圍、相關測試結果、尚存 RED 與效能表，**停止等待複查，不進入階段 3**。本輪僅完成上述核准與文件更新，未開始實作。

## 13. 階段 2 紀錄（2026-11-15，待複查）

範圍依第 12.3 節：紀錄精確篩選、`counts`、條件標籤、5,000／2,000 筆量測。未做月聚合 API、`asOf`、分析頁、returnTo／返回分析連結或總覽區塊。契約與生成型別本輪未改。

### 13.1 變更

| 檔案 | 內容 |
|---|---|
| `src/server/spending-filters.ts`（新） | 六字元集合常數（以字元碼定義，避免原始碼含不可見字元）；`normalizedColumn`／`normalizedValue` 皆為 `lower(btrim(…, 集合))`；`parseExactFilters`（重複參數、categoryScope 須為 direct 且有 categoryId、noMerchant 只收 1、merchant 與 noMerchant 互斥、名稱 1–120 字且去前後空白後不得為空）；`nameFilterPredicates`；`matchingTransactionIds`（本帳本、不限日期） |
| `src/server/records-search.ts` | 名稱條件先在**同一個 RepeatableRead 交易、同一 client** 內預查 ID，以 `id in` 併入交易條件；退款透過原交易條件自動同步；空 ID 陣列即零筆（`in: []`），不省略條件。direct 改為 `categoryId` 精確比對。有精確條件時排除往來。回應新增 `counts`，`count` 改為四項之和（數值與原本相同） |
| `src/server/records-page-keys.ts` | 排序鍵加入 direct 與同一組名稱 predicate（退款以 JOIN 的原交易 t 套用）；cursor scope 既已雜湊全部非 cursor 參數 |
| `src/app/(ledger)/records/page.tsx` | 讀 `merchant`／`noMerchant`／`title`／`categoryScope`（只收單一字串；categoryScope 須有 categoryId；merchant 優先於 noMerchant），其餘格式由伺服器 422 |
| `src/components/records-workspace.tsx` | 精確條件狀態併入 requestKey／網址；標籤「商家：X」「未填商家」「項目：X」「{大類}（未細分）」各可移除；換分類或移除分類時一併移除 direct；「清除條件」與主導覽重新開始（既有 F07 機制）一併清除；P4 筆數：僅 `recordType=expense` 且 `counts.refund > 0` 顯示「N 筆（消費 P 筆、退款 R 筆）」 |
| `tests/verification/records-exact-filters.spec.ts`（新） | 5,000 筆量測（第 4 節方法）與條件標籤／移除／P4／direct／項目正規化的畫面驗證 |

偏差：篩選面板仍不提供新條件（依第 3.2 節）；條件值以原寫法顯示於標籤（例如手改網址帶前後空白時照原值顯示），比對一律由伺服器正規化。

### 13.2 測試結果

| 範圍 | 結果 | 證據 |
|---|---|---|
| 後端整套 | 433 情境。`@N01` 69：**36 通過**、33 失敗；失敗全部是階段 3 範圍（`分析.feature` 31 個 `/analysis/month` 404 或 `asOf`，`本月總覽.feature` 2 個依賴 `/analysis/month`）。`所有紀錄搜尋.feature` 的 N01 情境全綠，含 55 筆完整合計／逐頁不重複／游標換條件被拒、每日收支 4 例、9 種 422、他人帳本隔離 | `test-results/n01-s2-backend-full.json`、`.summary.txt` |
| 後端既有 | 363 通過、1 失敗：`帳單確認與判定.feature:66` 的 After hook 清理 `test-results/fixtures-files` EPERM（非斷言），單獨重跑 1／1 通過 | `test-results/n01-s2-backend-eperm-rerun.log` |
| 前端整套 | 359 個：327 通過、32 失敗。31 個為 `@N01`（與前一輪同一批，皆屬階段 3／4：缺 `/analysis/month`、分析頁控制項、returnTo 返回連結、總覽區塊）；另 1 個既有 `往來/往來款頁.feature:8`（往來款列數 0≠1，與紀錄查詢無關），該 feature 以 `--repeat-each 2` 重跑 44／44 通過，判定為偶發 | `test-results/n01-s2-frontend-full.json`、`n01-s2-frontend-debt-rerun.log` |
| 前端 N01 進展 | `明細返回.feature`「商家條件第 2 頁進入明細再返回」現在通過第 2 頁、明細往返與「商家：全聯」條件標籤步驟，只停在階段 4 的「返回花費分析」連結 | `test-results/n01-s2-frontend.json` |
| verification | records、detail-return、shortcut-source、records-exact-filters：43／43 通過 | `test-results/n01-s2-verification-regression.log` |
| 靜態／單元 | check:specs（後端 407、前端 314）、bddgen、typecheck、ESLint、單元 24 檔／300 項通過 | `test-results/n01-s2-checks.log` |

### 13.3 ID 預查量測（累積 5,000 筆、單一商家 2,000 筆）

環境：AMD Ryzen 7 7700（16 執行緒）、31 GB、Windows 11（10.0.26200）、Node v24.13.1、PostgreSQL 18.6；Next dev。資料：5,000 筆支出（2024-01 至 2026-11）、單一商家 2,000 筆以四種前後空白寫法存放、未填商家 500 筆、80 筆退款（40 筆在 2026-10 該商家消費上）。伺服器時間＝同程序直接呼叫 `searchRecords`；客戶端＝HTTP 含驗證與 Next dev。首次直接呼叫 1 次另列、暖身 5 次不計、正式 20 次。複查更正：該首次直呼之前已完整讀過 HTTP 分頁，不能稱為冷快取／Next 冷啟動；原 JSON 欄位 serverColdMs 為當時命名，時間值保留。

第 2 次執行（與 records／detail-return／shortcut-source 同一隔離資料庫，該庫另有 records.spec 建的 10,000 筆他人帳本資料）；`test-results/n01-s2-perf-run2.json`：

| 案例 | 筆數 | 首次直接呼叫 | 伺服器 p50／p95 | 客戶端 p50／p95 | JSON 原始／gzip |
|---|---|---|---|---|---|
| 商家（不限日期，2,000 筆） | 2,040 | 80.9 | 45.4／48.9 | 63.7／70.5 | 36.8 KB／2.8 KB |
| 分析下鑽：2026-10 支出＋商家 | 88 | 145.9 | 140.5／**151.4** | 162.2／168.3 | 18.6 KB／3.3 KB |
| 未填商家（不限日期） | 500 | 28.1 | 26.0／30.4 | 42.1／50.6 | 37.6 KB／2.7 KB |
| 項目（不限日期） | 5 | 12.2 | 11.2／12.9 | 30.8／35.6 | 3.9 KB／0.8 KB |
| 對照：無精確條件 | 5,080 | 12.5 | 11.9／12.9 | 34.1／37.7 | 37.9 KB／2.9 KB |
| 對照：只含直接記在大類 | 3,386 | 14.2 | 11.5／15.6 | 32.7／39.4 | 37.7 KB／2.8 KB |

第 1 次執行（單獨跑本檔）同一資料集：商家（不限日期）p95 65.1、分析下鑽 p95 68.5、未填商家 29.7、項目 10.5、對照 12.0／10.5 ms。報告檔已被第 2 次覆寫，數字保留於本節與執行紀錄。

結論：全部案例的暖機伺服器 p95 都低於 400 ms 門檻（最高 151.4 ms），**不觸發停止**；未加索引、未改合計方案、未截斷。觀察：在當次資料與環境中，商家條件比無條件慢約 4–12 倍，「月份＋商家」下鑽最慢；可確認預查不限日期，2,000 個 ID 都參與後續條件。但單月查詢也比不限日期多兩次 days groupBy，尚無 query plan 或單因子對照，不能把 68→151 ms 的變化確定歸因於 ID 清單或他人帳本資料量。這是第 2.1 節的過渡方案，現階段量測通過；階段 3 的資料路徑決定見第 14.4 節，不直接擴寫 records 合計或增加索引。

### 13.4 尚存 RED 與停止點

- 後端 33 個、前端 31 個 `@N01` RED 全部屬階段 3（月聚合 API、`asOf`、總覽一致）或階段 4（分析頁、returnTo、返回連結、44px 樣式、React onChange）／階段 5（總覽區塊），未以 skip 或放寬斷言消除。
- 12.1 的兩項後續驗收：55 筆完整 BDD 已在本階段走完並通過；React onChange 與正式 44px 樣式仍留階段 4。

**停止等待複查，未進入階段 3。**

## 14. 階段 2 獨立複查（2026-11-15）

**結論：查詢口徑、分頁／每日合計、既有 verification 與 ID 預查量測均通過核對；另補查實際 UI，確認一項 P2：合法長商家／項目名稱會把移除按鈕擠出手機可視範圍。先修這一項，階段 2 尚未核准，未進入階段 3。**

### 14.1 本輪已確認的正確實作

- `matchingTransactionIds` 在既有 RepeatableRead callback 內、使用同一 client，與排序鍵／合計／明細／days 共用快照；以本帳本限制原交易，原交易不受日期限制，跨月退款可匹配。
- matchedIds 空陣列在 JS 為 truthy，仍產生 `id: { in: [] }`，沒有被當成未篩選；SQL 排序鍵與 ID 預查共用參數化的正規化 predicate。
- direct、merchant、noMerchant、title 與其他條件採 AND；退款看原消費，有精確條件即排除往來；counts／count 維持定義。四種 TransactionKind 已與 tally／支出種類核對。
- UI 的條件鍵、URL、明細返回目標與查詢暫存涵蓋新條件；換分類／移除分類會一起清除 direct，主導覽重設沿用 F07；P4 只在支出且有退款時補分項。
- 後端原始 JSON 的紀錄 N01 情境全通過，55 筆情境已走完 counts、550 合計、跨頁與 cursor 斷言。這項先前延後驗收可依本次交付證據關閉，非本輪重跑 BDD 的宣稱。
- 純階段 2 的前端 BDD 尚與後續 returnTo 混在同一流程，但本階段有獨立 verification 直接驗條件與筆數；可接受這個覆蓋安排，階段 4 仍須將整條流程轉綠。

### 14.2 P2：長條件標籤的移除按鈕在手機不可達

**位置：**`src/components/records-workspace.tsx:312` 的共用 chip renderer；`src/styles/pages/records.css:34` 的 `.filter-chip`／`.filter-chip-remove`。

**重現：**在專用隔離測試資料庫，以正常交易 API 建立合法 120 字的連續英文商家與項目（SHOP＋116 個 X、ITEM＋116 個 Y），金額 10、2026-10-01，從 `/records?month=2026-10&recordType=expense&merchant=…` 或 title 精確篩選，API 200 且只回該筆。320／390px 都重現：

| 寬度 | 條件 | 標籤寬 | 移除按鈕 x／寬 | 按鈕右緣 |
|---|---|---|---|---|
| 320／390 | 商家 | 1172.22px | 1159.22／44px | 1203.22px |
| 320／390 | 項目 | 1094.55px | 1081.55／44px | 1125.55px |

整頁 `documentElement.scrollWidth` 仍等於 320／390，因而「沒有整頁水平捲動」斷言會通過；實際 chip 已超出卡片並被版面裁切，名稱無法完整閱讀，移除按鈕不可視、不可在原位觸控。這是合法名稱造成的實際操作阻礙，不是非法網址容錯問題。中文可換行不代表連續英文／數字名稱也能正常使用。

**建議修法（成本低至中）：**為 chip 文字提供可收縮且可換行的區域，限制整個 chip 最大寬度於容器內，支援連續長字斷行，讓移除按鈕保持固定且可達的觸控範圍；必要時將文字包在 span。不截短送往 API 的條件值、不刪減可查名稱、不以整個 chip overflow:hidden 把按鈕一起藏掉。若修改共用 chip，亦需保留日期、分類、來源、搜尋等既有標籤的短字與移除行為。

**驗收：**加入正常交易／真實頁面的長商家與項目回歸；320／390 及桌面短字佈局正常，長名稱可讀，移除按鈕完整位於可視容器內且能點選；移除後 URL、API 條件、頁次與結果正確。除整頁寬度外須驗 chip／按鈕 bounding box 與可操作性，避免再次被外層裁切掩蓋。

**證據：**`test-results/n01-s2-review-long-chips.json`、`n01-s2-review-long-merchant-320.png`（另有兩種名稱×兩種手機寬度截圖）、`n01-s2-review-probe.log` 與 trace。審查用設定／測試在 `test-results/n01-s2-review-probe.config.ts`、`n01-s2-review-probe.spec.ts`；目前 1 項測試失敗，原因正是按鈕右緣 1203.22 > 320。這些不是新增到正式 specs 的驗收，也不是應用程式修改。

### 14.3 本輪獨立執行與效能解讀

本輪獨立執行：

- 原 records／detail-return／shortcut-source／records-exact-filters 四檔 **43／43 通過**，含實際瀏覽器 UI、F07 返回／主導覽、320px 分頁與四組配色；已查看新商家標籤截圖。
- 單元 **24 檔／300 項**、check:specs（407／314）、型別、ESLint 通過。
- 同一批 43 項中的 5,000／2,000 筆重新量測：商家不限日期 p95 **50.9ms**、月份＋支出＋商家 **145.5ms**、未填商家 **27.9ms**、項目 **19.8ms**；無精確條件 **23.5ms**、direct **19.4ms**。暖機伺服器時間都低於 400ms；最高案例客戶端 p95 178.5ms，與服務函式時間分列。
- 額外長標籤補查 **1 項失敗**，詳細四組量測見 14.2。因此不能只以原 43 項通過標記階段 2 全面通過。

證據：`test-results/n01-s2-independent-verification.log`、`n01-s2-independent-performance.json`、14.2 的補查檔。量測沿用交付腳本，未同時跑其他測試；補查在該批 runner 完整結束後另開隔離資料庫執行。

**非阻擋的量測說明修正：**腳本先透過 HTTP 逐頁查詢，才記錄 `serverColdMs`，所以該值只是本程序首次直接呼叫，不是冷資料庫／Next 冷啟動。第 13.3 節文字已更正；暖機 p95 的方法與門檻判定仍成立。後續量測腳本若沿用此欄位應同步正確命名，或另量真正的首次 HTTP 請求。月份最慢的根因尚未確認，不依兩次時間差直接判定瓶頸。

另核對交付的原始 BDD JSON：後端 N01 36 通過／33 RED，既有 363 通過／1 After EPERM；前端 N01 5 通過／31 RED，既有 322 通過／1 往來頁失敗。失敗檔案／步驟與交付說明相符，往來 feature 重跑 44／44、EPERM 情境單獨重跑通過的 log 亦已核對；「未重現」不等於根因已確認或整套重新全綠。**本輪未重跑整套 BDD**；33／31 個 N01 RED 仍依階段 3–5 排程。

初次沙箱測試連本機 PostgreSQL 5432 得 EACCES，改以獲准的既有隔離 runner 完成。兩次有效 runner 的資料庫均已標 dropped=true，3170／3171 測試服務已結束；tsconfig.json、next-env.d.ts 最終 SHA-256 與複查前相同。本輪沒有修改應用程式、契約或正式測試來源，只有三份審查 Markdown 與 test-results 下的審查腳本／產物。

### 14.4 階段 3 的查詢方向決定（尚未放行實作）

同意「月聚合不要再擴大 ID 清單」；具體採**原計畫的直接 SQL 資料來源＋domain 聚合**：

1. `/analysis/month` 按既定 month／groups 契約，直接讀所需期間的消費／退款事件，在 SQL 正規化名稱並讀取分類關聯，不呼叫 matchingTransactionIds、不經 records 的 id IN 清單。
2. 正規化 canonical 值直接交給 domain；整月／同期、退款、各模式分組、差額、占比與穩定標籤規則仍依既定純函式與測試。交易／退款資料使用同一 SQL 陳述式或同一 RepeatableRead 快照。
3. 先執行階段 3 原定 S／M／L 與分類投影量測。若證實事件傳輸或聚合成本超門檻，再提出保留日期粒度、標籤 tie-break 及完整分組的 SQL 預聚合方案，停下確認。現有 records 的 400ms 門檻已通過，沒有證據需要此時重寫其合計。

因此不把「SQL 合計」解讀成現在全面搬移 domain 規則、重寫 records 或替月 API 加商家精確篩選參數；月 API 沒有 ID 清單這個風險，先依原最小架構量測即可。

### 14.5 下一輪只收尾階段 2

修復 14.2 的長條件標籤，將補查轉為正式相關 UI 回歸，保留長名稱與實際按鈕可達斷言；驗證移除後條件／頁次、既有短字標籤與 F06／F07 鄰近回歸。僅修改必要的 chip markup／CSS／測試，不更動 SQL／契約，也不開始月聚合 API。

完成後附新截圖、補查轉綠及相關回歸結果，再停下複查。**階段 3 尚未核准。** 手改網址的前後空白照原值顯示這項小偏差可接受，不影響伺服器比對；不是這次 P2 的修復替代方案。

## 15. 階段 2 收尾：長條件標籤 P2 修正（2026-11-15）

**範圍：**只處理 14.2。只改 chip 的 markup／CSS 和正式回歸測試；沒有動 SQL、契約、API，也沒有開始月聚合。

### 15.1 修改

- `src/components/records-workspace.tsx` 的共用 chip renderer：文字包進 `span.filter-chip-label`，移除鍵維持同一顆 button。chip 的 `textContent` 不變，既有用文字比對標籤的測試不受影響。
- `src/styles/pages/records.css`：
  - `.filter-chip` 加上 `max-width: 100%`、`min-width: 0`，整個標籤不會超出容器。
  - `.filter-chip-label` 可收縮（`flex: 0 1 auto; min-width: 0`），並加上 `overflow-wrap: anywhere`，連續英數字也能換行。
  - 移除鍵沿用 `flex: 0 0 auto` 的固定尺寸：桌面 32px，920px 以下 44px。
  - 多行時固定圓角，桌面 16px、手機 `--tap-min / 2`。短字標籤的高度與外觀不變。
  - 沒有用 `overflow: hidden`，也沒有截短條件值。

### 15.2 正式回歸（`tests/verification/records-exact-filters.spec.ts` 第 3 項）

- **資料：**用正常交易 API 建立一筆合法 120 字的商家（SHOP＋116 個 X）與項目（ITEM＋116 個 Y）。
- **頁面與寬度：**在 320、390、1280px 下，分別開啟商家和項目精確篩選頁面。
- **逐項檢查：**
  - 名稱完整，文字區沒有溢出。
  - 標籤在卡片範圍內。
  - 移除鍵在標籤內，也在畫面內。
  - 觸控尺寸：手機 ≥ 44px，桌面 ≥ 32px。
  - 在移除鍵中心點做 `elementFromPoint` 命中測試，能點到移除鍵本身。
  - 整頁沒有水平捲動。
- **點選移除：**實際點下移除鍵後確認：
  - 送出的 records 查詢與網址都不再帶該條件，也不帶 cursor（回到第一頁）。
  - 月份與 `recordType=expense` 仍保留。
  - 只剩「2025 年 6 月」「支出」兩個標籤。
- **短字標籤：**桌面「支出」標籤仍是單行，高度 ≤ 32px。

**紅燈確認：**暫時還原修改前的 chip CSS，新回歸在「標籤右緣在卡片內」失敗（`test-results/n01-s2-long-chip-red.log`）；換回修正後通過。

量測結果（`test-results/verification/n01-records-long-chips.json`）：

| 寬度 | 標籤左～右 | 卡片右緣 | 標籤高 | 移除鍵左～右／寬 | 命中 | 整頁寬 |
|---|---|---|---|---|---|---|
| 320 | 31～289 | 304 | 139（商家）／139（項目） | 245～289／44 | 是 | 320 |
| 390 | 31～359 | 374 | 121／103 | 315～359／44 | 是 | 390 |
| 1280 | 285～1225 | 1248 | 67／67 | 1193～1225／32 | 是 | 1280 |

截圖：`test-results/verification/n01-records-long-{merchant,title}-{320,390}.png`。

### 15.3 本輪執行結果

- **verification：**records、detail-return、shortcut-source、records-exact-filters 共 **44／44 通過**（原 43 項加 1 項新回歸），涵蓋 F06 標籤、F07 返回與主導覽、320px 分頁（`test-results/n01-s2-long-chip-verification.log`）。
- **前端 BDD（總覽與查詢、收支兩個目錄）：**129 項通過，31 項失敗。逐項對照階段 2 整套結果（`n01-s2-frontend-full.json`），這 31 項全是 `@N01`，修改前也都失敗，沒有原本通過、這次失敗的項目（`test-results/n01-s2-long-chip-frontend.log`）。
- **靜態檢查：**型別、ESLint、check:specs（407／314）通過。
- **單元測試：**24 檔／300 項通過，前提是以 `D:\` 為工作目錄執行。

**Vitest 異常的重現條件（新發現）：**同一指令 `npx vitest run`，`cwd` 是小寫磁碟代號 `d:\…\web` 時，24 檔全部在 `describe` 報 `TypeError: Cannot read properties of undefined (reading 'config')`，回報「no tests」；改成 `D:\…\web` 就全部通過。已用 `spawnSync` 兩種 `cwd` 穩定重現。

推測原因是路徑大小寫不同，讓 vitest 的 runner 模組被載入兩份。這一點未深入證實。從小寫路徑開啟的終端機（例如 VS Code 工作區是 `d:`）會碰到。本輪不修改 vitest 設定，只記錄條件。

**階段 3 尚未核准，未開始。**

## 16. 階段 2 收尾獨立複查與核准（2026-11-15）

**結論：14.2 的長條件標籤 P2 關閉，階段 2 核准，可於下一輪開始階段 3；本輪不直接實作。** 已核對 chip renderer／CSS／正式回歸並實際啟動隔離資料庫與瀏覽器。沒有發現此次 span／CSS 修改造成的功能回歸；F06 一個非穩定的請求觀察失敗另列 16.3，不隱藏主輪結果。

### 16.1 P2 修復確認

- chip 文字包在 `.filter-chip-label`，原始文字與 API 條件值不變；max-width、min-width 與 overflow-wrap 使連續長字可換行，移除按鈕固定大小。未加 overflow:hidden 或截短查詢值。
- 獨立重跑正式新案例，使用正常交易 API 建立 120 字名稱；320／390／1280 下，merchant 與 title 共六組均通過完整文字、文字區不溢出、chip／按鈕位置、尺寸、命中與實際移除驗證。

| 寬度 | 商家／項目 chip 右緣 | 卡片右緣 | 按鈕右緣／寬 | 命中／文字溢出 |
|---|---|---|---|---|
| 320 | 289px | 304px | 289／44px | 是／0px |
| 390 | 359px | 374px | 359／44px | 是／0px |
| 1280 | 1225px | 1248px | 1225／32px | 是／0px |

- 實際移除後網址與 records 請求不再帶該名稱／cursor，保留月份與 expense，留下月份、支出兩個標籤；桌面短字標籤高度斷言通過。此案例起點是單筆結果，並未宣稱從第 2 頁移除長名稱的路徑另外測過；通用分頁重設仍有既有紀錄回歸。
- 已查看本輪 320px 長商家截圖，移除按鈕可視，完整名稱可換行閱讀。核對交付的舊 CSS RED log，失敗值 1203.21875 > 卡片右緣 304，與第 14 節原補查一致；本輪未再次還原業務 CSS。

新量測／截圖：`test-results/verification/n01-records-long-chips.json`、`n01-records-long-{merchant,title}-{320,390}.png`。正式新測試在本輪主驗證第 20 項通過。

### 16.2 本輪獨立執行範圍

| 檢查 | 本輪結果 |
|---|---|
| verification 四檔、略過 5,000-record ledger 效能案例 | **42／43 通過**；新增長標籤及其他 records／F07／四配色驗證通過，1 項 F06 游標觀察失敗，見 16.3 |
| 該 F06 案例另以 repeat-each 3 重跑 | **3／3 通過**；保留主輪失敗紀錄，不改寫為 43／43 |
| 單元，cwd 大寫 D:\\…\\web | **24 檔／300 項通過** |
| 單元，cwd 小寫 d:\\…\\web | **24 檔失敗、no tests**，與 15.3 的 config 錯誤相同，見 16.4 |
| 型別、ESLint、check:specs | 通過；規格數 407／314 |

本輪沒有改 SQL／API，所以沒有重複效能量測，沿用第 14 節已獨立通過的 p95 145.5ms 證據。第 15 節的整組 44／44 為實作輪結果；本輪選取 43 項，不混用兩輪數字。

交付的前端 BDD log 核對為 129 通過／31 個 N01 失敗；本輪未重跑 BDD，也未宣稱後續分析／總覽功能已完成。N01 後端 33 個與前端 31 個預期 RED 仍依原階段排程。

證據：`test-results/n01-s2-close-independent-verification.log`、`n01-s2-close-source-rerun.log`、`n01-s2-close-unit-upper.log`、`n01-s2-close-unit-lower.log`。兩次有效 UI runner 的隔離資料庫與服務均已清理；tsconfig.json／next-env.d.ts 最終內容雜湊與本輪啟動前相同。本輪只更新三份 Markdown 與驗證產物，未修改應用程式、契約或測試來源。

### 16.3 非阻擋追蹤：F06 翻頁的請求觀察

主輪失敗在 `tests/verification/shortcut-source.spec.ts:118`：「換來源或移除來源回到第一頁，不沿用舊 cursor」。切為捷徑來源後再點下一頁，只等待 `networkidle`，立即從已收集陣列取最後請求，該次 cursor 為 null；這不是新長標籤案例失敗，也沒有已確認的錯誤財務結果。

針對同一未修改案例在新隔離 runner 連跑三次均通過。原始碼可見這一段不像第一次翻頁有頁次狀態等待；頁面讀取則在 effect／timer 排程後發出，符合測試未等待正確續頁請求的時序特徵。但未完成機制證明，不能直接聲稱「肯定無關」或已查明根因。失敗 trace 使用共用 outputDir，已被後續重跑覆寫，完整主輪失敗 log 保留；本結論依原始碼、log 與針對重跑，非 trace 根因分析。

處理：列 F06 測試穩定性 P3，不阻擋已實證修復的 chip P2 或階段 3；後續重用此案例時，以符合 channel／cursor 的 request 或 response、畫面第 2 頁作明確等待，勿以任意 sleep 或放寬斷言掩蓋。若後續可重現實際頁次／查詢錯誤，再按功能問題重新定級。

### 16.4 Vitest：磁碟代號大小寫條件已獨立重現

以同一 Node／`node_modules/vitest/vitest.mjs run`，只變更 spawn 的 cwd，讀回 cwd 確認：

- `D:\\…\\web`：exit 0，300 項通過。
- `d:\\…\\web`：exit 1，24 檔在 describe 出現 `Cannot read properties of undefined (reading 'config')`，沒有跑到測試。

這確認了**重現條件**，可先固定大寫磁碟代號的工作目錄；「因兩份 runner 模組」仍是待證實假說，不在本輪改套件或設定。後續階段的驗證命令明確從大寫 D:\\ 執行，避免將環境載入失敗誤認為業務測試 RED。

### 16.5 下一輪僅放行階段 3

依第 6、14.4 節：

1. 實作 periods／monthly-spending 純函式、server 與 `/api/v1/analysis/month`；舊 analysis 回應補伺服器 asOf，原數字口徑不變。
2. 直接 SQL 讀取並正規化消費／退款事件，共用單一陳述式或 RepeatableRead 快照；不走 records ID 預查。期間、完整分組／占比、退款、穩定標籤與整月／同期比較依原規格，保留純函式驗證。
3. 對應後端 N01 月聚合／總覽一致情境轉綠，涵蓋未來日期、跨月／selfAmount=0 退款、大小寫／空白、保留字、未細分、他人帳本、日期邊界及完整下鑽核對；精確紀錄與既有趨勢口徑回歸不能退步。
4. 執行原定 S／M／L 與 category-only 量測，保留全部正式樣本；正確區分首次請求與暖機，依既定 M p95 300ms、L 800ms／gzip 80KB 門檻，超過即停下回報。是否 SQL 預聚合依證據再議，不擴寫 records 合計或改契約。

撰寫程式前依 AGENTS.md 讀本地 Next 對應指南。完成階段 3 後交付測試、尚存 RED 與量測表並停止複查，**不開始階段 4 分析 UI／returnTo／44px 與階段 5 總覽入口**。本輪僅核准下一輪範圍，未開始實作。

## 17. 階段 3 紀錄：單月聚合 API、asOf 與量測（2026-11-15，待複查）

範圍依第 16.5 節：月聚合純函式、server、`GET /api/v1/analysis/month`、舊分析回應補 `asOf`、單元測試與 S／M／L 量測。未做分析頁、網址模組、returnTo／返回分析、總覽「花在哪裡」區塊；契約與生成型別未改。撰寫前已讀本地 Next 16.4 的 Route Handlers 指南：本專案開啟 `cacheComponents`，此 GET 讀取 `request.url` 與資料庫，於請求時執行，與既有分析 route 相同。

### 17.1 變更

| 檔案 | 內容 |
|---|---|
| `src/domain/spending-periods.ts`（新） | `taipeiDate`、`spendingPeriods(month, asOf)`：past 比上月整月；current 比「上月 1 日至同日，沒有同日取上月最後一天」；future 無比較。`spendingQueryPeriods` 只回傳整月與上期比較期間兩段 |
| `src/domain/monthly-spending.ts`（新） | 輸入 SQL 已正規化的事件，輸出契約 `MonthlySpending`：整月／本期／上期 totals、三種分組、子類與「大類（未細分）」拆解、占比、`previousState`、`changePercent`、顯示名稱 tie-break、預設排序。不做 trim／lower |
| `src/server/spending-filters.ts` | 新增 `trimmedColumn`（`btrim(欄位, 同一組六字元)`），顯示名稱與 canonical 共用同一常數與欄位白名單；既有函式未改 |
| `src/server/monthly-spending.ts`（新） | **單一 SQL 陳述式**（UNION ALL）讀消費與退款事件與分類／大類名稱；只讀整月與上期比較期間，不讀上月比較期間之後的日期；不呼叫 `matchingTransactionIds`、不經 records ID 清單 |
| `src/app/api/v1/analysis/month/route.ts`（新） | `month` 預設伺服器台北本月；`month` 重複／格式錯，`groups` 重複參數、空值、未知值或重複值 → 422 `RANGE_INVALID` |
| `src/app/api/v1/analysis/route.ts` | 回應加 `asOf`（伺服器台北今天）；預設月份改由同一個 `taipeiDate` 取年月，數值與期間口徑不變 |
| `tests/domain/spending-periods.test.ts`、`monthly-spending.test.ts`（新） | 36 項，見 17.3 |
| `tests/verification/monthly-spending-performance.spec.ts`（新） | S／M／L 量測與正確性核對，見 17.4 |

### 17.2 實作細節與偏差（請一併複查）

1. **口徑**：消費＝`expense`、`split_payment`、`paid_by_other` 的 `amount`，依交易日期；退款依退款日期、以 `selfAmount` 計，只取原消費為 `expense`／`split_payment`，歸原消費的分類、商家、項目。與 `/overview`、`/analysis` 相同條件。
2. **分組集合**＝整月有事件 ∪ 上期比較期間有事件。本月模式下，上月比較期間之後（例如 10/16–10/31）的事件不形成分組、不進任何數字。`previousOnly` 即「整月沒有事件」。
3. **顯示名稱**依序取：所選月的消費 → 上期比較期間的消費 → 退款原消費；同一層依原交易日期、`created_at`（SQL 以微秒字串輸出）、`transaction_id` 遞減。退款事件一律屬第三層，即使退款日在所選月。
4. **children**：只要大類底下有任一事件記在子類就列出，直接記在大類者為 `category:<大類>:direct`「{大類}（未細分）」；全部直接記在大類則省略。子列 `share` 一律 null。
5. **排序**：`inSelectedMonth` 在前 → 整月淨額遞減 → key 字碼序遞增（不用 `localeCompare`，避免依執行環境語系變動）。
6. **偏差：百分比捨入。** `changePercent` 與 `share` 採正負對稱的四捨五入（-2.5 → -3）；既有 `/analysis` 的 `Math.round`（-2.5 → -2）未改。兩者只在恰好 .5 的負值不同，契約寫「四捨五入」。如需與舊 API 完全一致可改回 `Math.round`。
7. `asOf` 由伺服器 `now()`（測試時鐘）換算台北日期；月 API 與舊分析 route 共用 `taipeiDate`。

### 17.3 測試結果

| 範圍 | 結果 | 證據 |
|---|---|---|
| 後端整套 | **433 情境全數通過**（2,873 步）。`@N01` **69／69**：`分析.feature` 38 個（N01 31）、`本月總覽.feature` 16 個（N01 2）、`所有紀錄搜尋.feature` 46 個（N01 36）全綠。第 13.4 節列的 33 個階段 3 RED 全部轉綠；先前偶發的 EPERM 本輪未出現 | `test-results/n01-s3-backend-analysis.json`、`.log` |
| 單元（cwd 大寫 `D:\…\web`） | **26 檔／336 項通過**（原 300＋新 36） | `test-results/n01-s3-checks.log` |
| 型別、ESLint、check:specs | 通過；規格數 407／314 | 同上 |
| 前端 BDD 整套 | 359 個：**328 通過、31 失敗**（20.6 分鐘）。31 個與階段 2 整套（`n01-s2-frontend-full.json`）的 `@N01` 失敗逐項（檔案＋行號）相同，全屬階段 4／5；**沒有新增失敗**。階段 2 的往來頁偶發（`往來款頁.feature:8`）本輪通過。趨勢「結束月份尚未結束」情境雖然 API 已有 `asOf`，仍因畫面尚未使用而失敗，屬階段 4 | `test-results/n01-s3-frontend-full.log` |

後端命令原意只跑兩個 feature，但 cucumber 會把 CLI 路徑與設定檔路徑合併，實際跑了整套；結果以整套計。

新單元測試涵蓋：期間（已過完、11/15、3/31→2/28、閏年 2/29、跨年、5/31→4/30、11/30、12/1、未來、查詢期間不含 10/16 之後、非法輸入）；台北 23:59／00:00；三種分組列加總與比較加總；子類／未細分互斥；不拆解時省略 children；`selfAmount=0`；未填商家；跨月退款與 10 月不受影響；只有上期的組；上期比較期間外不形成分組；未來日期進整月不進同期；未來月份比較為 null；四種 `previousState`；占比（0% 列、負組、淨額 0）；`none`／`missing`／空字串不撞鍵；顯示名稱三層與同日 tie-break；排序穩定；只回要求的模式。單元測試是在實作後補寫，沒有先看到 RED；RED 證據是後端 33 個情境在階段 2 時的實際失敗。

### 17.4 S／M／L 量測

環境：AMD Ryzen 7 7700（16 執行緒）、31 GB、Windows 11（10.0.26200）、Node v24.13.1、PostgreSQL 18.6、Next dev（verification 隔離資料庫，workers 1，未同時跑其他測試）。每種規模一個獨立帳本，2025-12 至 2026-11 共 12 個月，每月筆數／項目名／商家／退款依第 4 節；商家與項目帶四種前後空白寫法與大小寫變化，最後 10% 交易未填商家；8 個大類（4 個各 2 個子類）；退款一半跨月、每 7 筆 1 筆 `selfAmount=0`。所選月份 2026-11，測試時鐘 asOf 2026-11-25（本月，比較 10/1–10/25）。

方法：首次 HTTP 請求另列，route 的 Next dev 首次編譯由 S 的正確性請求先吸收，不在任何樣本內；「首次直接呼叫」只是本程序第一次呼叫服務函式，不是冷資料庫。暖身 5 次不計、正式 20 次循序，p50 取第 10、11 筆平均、p95 取排序後第 19 筆。伺服器時間＝本程序直接呼叫 `getMonthlySpending`／`getOverview`；客戶端＝HTTP 含驗證與 Next dev。兩者分列。

| 規模 | 案例 | 分組數（類／商家／項目） | 首次 HTTP | 首次直呼 | 伺服器 p50／p95 | 客戶端 p50／p95 | JSON 原始／gzip |
|---|---|---|---|---|---|---|---|
| S | 完整分組 | 8／31／50 | 45.2 | 6.7 | 2.1／**2.4** | 17.4／21.3 | 30.9／3.4 KB |
| S | `groups=category` | 8 | 15.1 | 2.8 | 1.9／2.2 | 16.5／20.6 | 7.9／1.4 KB |
| S | 對照：總覽 | — | 37.1 | 186.5 | 5.8／10.4 | 19.5／23.2 | 4.2／1.1 KB |
| M | 完整分組 | 8／121／250 | 29.5 | 7.6 | 6.4／**6.9** | 20.0／21.1 | 114.1／10.5 KB |
| M | `groups=category` | 8 | 18.0 | 5.9 | 5.5／6.1 | 18.9／19.7 | 8.0／1.6 KB |
| M | 對照：總覽 | — | 30.2 | 12.9 | 14.7／18.2 | 25.9／28.1 | 4.1／1.0 KB |
| L | 完整分組 | 8／501／1,200 | 47.3 | 20.7 | 15.2／**17.7** | 32.0／35.0 | 497.7／**42.2** KB |
| L | `groups=category` | 8 | 27.1 | 13.4 | 13.6／14.7 | 26.7／30.0 | 8.1／1.6 KB |
| L | 對照：總覽 | — | 59.5 | 45.9 | 47.1／53.2 | 58.4／61.8 | 4.2／1.0 KB |

單位 ms（JSON 除外）。商家數含「未填商家」一組。報告：`test-results/verification/n01-monthly-spending-performance.json`；執行紀錄：`test-results/n01-s3-perf-run1.log`（量測只跑一次正式執行，未挑選結果）。

**門檻判定：**M p95 6.9 ≤ 300 ms；L p95 17.7 ≤ 800 ms；L gzip 42.2 ≤ 80 KB。**全部未觸發停止**，不需 SQL 預聚合、索引或分段載入；未截斷分組。總覽 `groups=category` 的伺服器 p95（2.2／6.1／14.7 ms）都低於同規模總覽本身（10.4／18.2／53.2 ms）。

腳本第一次執行在建立資料時失敗：帳號系統把信箱轉小寫，腳本用含大寫的信箱查使用者查不到，尚未進入量測；改用小寫信箱後才是上表那次正式執行。

**限制與觀察（未驗證，不阻擋）：**

1. 資料集各月共用同一組名稱，上期才出現的組數為 0，L 的分組合計 1,709 組，原始 JSON 平均每組約 298 bytes。若上期名稱與本月完全不重疊，組數可能接近兩倍，原始 JSON 約 1 MB，gzip 可能接近 80 KB 門檻；這是推估，沒有量測。如需定論，可加一個名稱不重疊的 L 變體。
2. L 的原始 JSON 約 498 KB。正式環境是否壓縮、iPhone Safari 解析與繪製時間，留到階段 4 在實機或模擬確認；本輪沒有前端。
3. S 總覽首次直接呼叫 186.5 ms 是本程序第一次載入該服務與連線，不是聚合 API 本身。

### 17.5 尚存 RED 與停止點

- 後端 N01 已無 RED。
- 前端 `@N01` 仍屬階段 4（分析頁單月模式、網址、returnTo／返回連結、44px、趨勢文案）與階段 5（總覽「花在哪裡」），本輪不處理。詳細數字見 17.3 前端列。
- 第 16.3 節 F06 翻頁等待（P3）與第 16.4 節 Vitest 磁碟代號大小寫仍是追蹤項，本輪沒有更動。

**停止等待複查，未進入階段 4。**

## 18. 階段 3 獨立複查與三點決策（2026-11-15）

**結論：月 API、期間／退款／分類口徑、下鑽及既有趨勢 asOf 的核心實作確認正確，獨立 N01 後端 69／69 通過。先完成 18.2 的捨入一致性與正式量測腳本收尾，再核准階段 4。** 本輪未修改應用程式、契約、生成型別或正式測試來源；只有審查文件與 test-results 下的變體／證據。

### 18.1 已確認的實作與本輪驗證

- SQL 使用單一 UNION ALL 陳述式讀取消費與退款，期間是整月與上期比較期間兩段，沒有走 records ID 預查；事件日期、原消費條件、selfAmount、分類與正規化欄位已核對。NULL／空商家、none／missing 命名空間、未細分與子類互斥、顯示名稱三層與微秒 tie-break 均與規格相符。
- domain 不另做 trim／lower，依 canonical 分組；整月、本期比較、上期比較獨立加總，未來日期不混入本期同期，零個人金額退款仍有事件旗標／筆數。上期狀態與占比不可用條件正確。
- 本輪 `npm run test:backend -- --tags '@N01' …` 在隔離資料庫實際執行 **69 情境／550 步全部通過**，已確認不是只有 dry-run 或部分步驟到達。使用 tags 避免 CLI feature 路徑與設定檔 glob 合併；PowerShell 的 @N01 必須加引號。
- 本輪從大寫 D:\\ 執行單元 **26 檔／336 項通過**；型別、ESLint、check:specs（407／314）通過。
- 另解析交付的後端完整 JSON，確為 433／433（N01 69、既有 364）；前端完整 log 的 JSON 為既有 323 通過、N01 5 通過／31 失敗。31 個失敗的檔案＋行號集合與階段 2 完全相同，沒有新增的前端失敗。**整套 433 與前端 359 為交付證據核對，非本輪重跑整套。**
- 單元是實作後補寫，接受如實記錄；階段 2 的 33 個 BDD RED 已有先前證據，這輪獨立通過驗收可以證明行為轉綠，不追認為這 36 項單元曾先 RED。

證據：`test-results/n01-s3-review-backend.json`／`.log`、交付的 `n01-s3-backend-analysis.json`、`n01-s3-frontend-full.log`。前端畫面本輪沒有實作或驗收。

### 18.2 收尾項目與決策

| 項目／優先級 | 決定與理由 | 下一輪範圍 |
|---|---|---|
| C1 百分比一致性／P2、低成本 | 新 API 改採既有 `/analysis` 的 Math.round，避免同一完整月份在兩個模式出現不同百分比。正負對稱並非金額加總錯誤，但屬尚未定案的跨模式顯示差異；本次決策選一致性，不改舊 API 或原始金額。 | 修改新 API 使用的取整 helper／呼叫及相應測試，名稱與註解要符合實際規則；先寫負半值的失敗回歸，再修正。至少驗 +2.5→3、-2.5→-2、+0.5→1，以及 API 輸出的 -0.5→0；再以同一已過完月份核對兩 API。 |
| C2 聯集量測與原始樣本／P3、低至中成本 | 正式腳本各月共用名稱，且 measure 只回傳統計摘要，沒有保留第 16.5 節要求的 20 次原始樣本。本輪已補量證明可行，但正式驗證也要能持續涵蓋。 | 將每月名稱不重疊的 L 變體納入正式量測，斷言確有 previousOnly 與完整聯集；正式報告保留全部 server／client 20 次樣本及 raw／gzip bytes，能重算 p50／p95。可只增加一個 L 變體，不需把每次整個 S／M／L 翻倍。保留本輪兩次審查結果，不挑較快者。 |

捨入具體證據（`test-results/n01-s3-rounding-review.json`）：同一已過完月份，上期 400、本期 390，精確差率 -2.5%，目前月 API 為 -3、舊規則為 -2；上期 200、本期 199，月 API -1、舊規則輸出 0。原始金額與差額皆相同，這是顯示規則差異。修正時不要用先取整比例再乘 100 的雙重捨入。

不用因 C1 擴寫欄位／改資料模型或重寫舊分析；若為釐清規則需要更新契約文字，只限百分比說明並重新生成，契約形狀與既有數值口徑保持。

### 18.3 名稱不重疊的獨立補量

使用現有正式量測腳本建立 test-results 下的審查變體：每筆商家／項目名稱加原交易月份前綴，各月的非空名稱不合併；保留 12 個月、原 S／M／L 數量、正規化變體、未填商家與跨月／零個人金額退款。測試斷言 previousOnlyTitles > 0、項目聯集大於單月項目數 1.5 倍，以及原有月淨額／筆數／分組加總正確性。

兩次均為隔離 runner，循序暖身 5 次、正式 20 次，沒有同時跑其他測試：

| 審查輪次 | 規模 | 商家／項目分組 | 只有上期的項目 | 完整分組伺服器 p95 | HTTP p95 | 原始／gzip KiB |
|---|---|---|---|---|---|---|
| 1（摘要） | S | 56／95 | 44 | 2.9ms | 28.3ms | 54.5／4.8 |
| 1 | M | 243／464 | 207 | 7.6ms | 23.8ms | 227.3／15.8 |
| 1 | L | 1026／2278 | 1038 | 18.7ms | 47.2ms | 1037.7／64.3 |
| 2（原始樣本） | S | 57／95 | 44 | 3.2ms | 20.6ms | 54.8／4.8 |
| 2 | M | 243／463 | 206 | 8.3ms | 24.6ms | 226.9／15.8 |
| 2 | L | 1029／2276 | 1036 | 20.5ms | 52.9ms | 1038.0／64.4 |

各規模另有 8 個分類，商家含共用的未填商家；跨月退款也可能引入更早月份的原消費名稱，因而不是機械地把單月組數乘二。退款目標依隨機 UUID 排序選取，兩輪聯集組數略不同，已保留實際數字，不宣稱逐筆相同資料。兩輪 L 都低於 800ms／80KiB，M 低於 300ms，未觸發停止；目前無需預聚合、索引或分段載入，不截斷分組。

第一輪發現原腳本未保留 raw samples 後，第二輪只在審查變體補上所有原始樣本與 byte counts，再完整執行；未覆寫第一輪報告。已另外重算第二輪所有案例的 p50／p95，20 筆 server 與 client 樣本數及統計值均相符。category-only 的 L 伺服器 p95 兩輪為 17.2／16.6ms。

審查變體／證據：

- `test-results/n01-s3-disjoint.config.ts`、`n01-s3-disjoint.spec.ts`。
- 第一輪 `n01-s3-disjoint-performance.json`、`n01-s3-disjoint-review.log`。
- 第二輪 `n01-s3-disjoint-samples-performance.json`、`n01-s3-disjoint-samples-review.log`（含全部正式樣本）。

這只證明該 L 變體通過，名稱長度／資料分布或更多分組仍可能產生不同大小，不能推論 API 存在固定 80KiB 上限。

### 18.4 階段 4 的 iPhone 驗證輸入

接受將解析／繪製留到階段 4，後端本輪無新 UI。改用本次約 **1.01MiB 原始 JSON、64KiB gzip** 的 L 聯集回應作較大資料基準，而不只測原本約 498KiB 的共名資料。屆時分開記錄網路傳輸、JSON 解析、初次呈現、切彙總／排序、展開全部與下鑽返回，確認 Skeleton、互動與資料正確性；正式環境是否實際壓縮須另看回應／傳輸證據。

Chromium 模擬只能代表本機證據；iPhone Safari／安裝版仍由實機確認，不能把伺服器 20ms 當成手機整體體驗。現階段不預先加虛擬列表、縮減分組或改資料契約。

### 18.5 下一輪僅收尾階段 3

依 C1 統一捨入並補正反例／同期間兩 API 的一致性驗收；依 C2 將 L 聯集變體與 raw samples 納入正式量測。重跑受影響的單元與 N01 後端、必要的舊趨勢回歸及更新後量測，保留所有結果，型別／ESLint／規格檢查通過後再停下複查。大寫 D:\\ 工作目錄、F06 等待追蹤維持第 16 節處理，不混入這次產品修改。

本輪三個有效隔離 runner（兩次審查量測、一次 N01 後端）均已刪除專用資料庫；tsconfig.json／next-env.d.ts 與複查前 SHA-256 相同。**階段 4 尚未放行；本輪未修改業務程式。**

## 19. 階段 3 收尾：捨入一致性與量測腳本（2026-11-15，待複查）

範圍依第 18.5 節，只處理 C1、C2。未開始階段 4；資料模型、契約形狀、records 查詢都沒有動。

### 19.1 C1：百分比與既有分析統一

- 新增 `src/domain/change-percent.ts`：`roundPercent`＝`Math.round`（-2.5 → -2），再加 0 把 -0 轉成 0；`changePercent(本期, 上期)` 沿用既有 `((本期 − 上期) / 上期) * 100` 的運算式，只取整一次，上期 ≤ 0 回 null。
- 月 API 的 `changePercent` 與 `share` 改用它，移除 `roundHalfAway`。
- **既有 `/analysis` 的 `comparison.changePercent` 也改呼叫同一個函式。** 運算式與原本逐字相同，只多了 -0 → 0（JSON 原本就輸出 0），因此舊 API 的輸出不變。共用函式是為了避免日後兩邊又各改一份。
- **發現：舊運算式有浮點誤差。** 例如 29／40 算出 -27.500000000000004，取整為 -28；精確值 -27.5 依 Math.round 應為 -27。在上期 1–5,000、本期 0–2 倍上期的全部組合中，有 400 組和「先乘 100 再除」的整數算法結果不同。本次依決策以一致性為先，兩個 API 都保留舊運算式，並以單元測試固定 29／40 → -28；不在本輪修正舊 API。如果要改成精確算法，應兩個 API 一起改。
- 契約只更新三處說明文字（`Analysis.comparison.changePercent`、`SpendingComparison.changePercent`、`SpendingGroup.share`），改寫成「Math.round 取整（半值往正方向，-2.5 → -2）」並互相指明一致；`gen:api` 重新產生後，`src/contracts/api.ts` 只有這三行註解不同。

**測試（先 RED 後 GREEN）：**

| 測試 | RED 證據 | 修正後 |
|---|---|---|
| 單元 `monthly-spending.test.ts`：上期／本期 400／410、400／390、200／201、200／199、40／29 → 3、-2、1、0、-28（以 `Object.is` 比對，-0 不算通過） | 舊實作下 400／390 得 -3、200／199 得 -1，2 項失敗；`change-percent.test.ts` 因模組不存在而失敗（`test-results/n01-s3c-rounding-red.log`） | 通過 |
| 單元 `change-percent.test.ts`（新）：+2.5→3、-2.5→-2、+0.5→1、-0.5→0（非 -0）、-2.6→-3；29／40 → -28；上期 0／負值 → null | 同上 | 通過 |
| 後端 `分析.feature` 新 Rule「已過完月份的增減百分比與既有分析同月一致」：4 例（3%、-2%、1%、0%），新步驟「花費去向的百分比與既有分析同月相同」核對 2026-10 在兩個 API 的本期、上期金額與百分比 | 暫時把 `roundPercent` 換回正負對稱規則跑這 4 例：-2% 與 0% 兩例「百分比不符」失敗，3%、1% 通過（`test-results/n01-s3c-backend-rounding-red.log`）；之後已還原實作 | 4／4 通過 |

DSL 已補新步驟（`specs/truth/features/backend/總覽與查詢/dsl.md`）。RED 驗證第一次因 `--name` 含空白經 npm 傳遞被拆開，結果 0 情境，runner 拒絕空跑；改用不含空白的名稱後才是上表那次。

### 19.2 C2：量測腳本

`tests/verification/monthly-spending-performance.spec.ts`：

- 新增 `L-disjoint`：與 L 同數量，商家與項目名稱加上交易月份，各月不重疊；套用 L 的門檻（800 ms、80 KiB）。斷言確有只在上期出現的項目，且項目聯集大於單月項目數 1.5 倍。只加這一個變體，S／M／L 不翻倍。
- 每個案例保存全部 20 次正式樣本：`serverSamplesMs`、`clientSamplesMs`（未取整、依執行順序）與 `responseBytes.raw／gzip`。

本輪正式執行一次（隔離 runner，未同時跑其他測試），報告 `test-results/verification/n01-monthly-spending-performance.json`，另存一份 `test-results/n01-s3c-perf.json`；第 17 節那次的報告另存為 `test-results/n01-s3-perf-run1.json`，沒有覆蓋掉。已從原始樣本重算每個案例的 p50／p95，與報告值全部相同，每組都是 20 筆。

| 規模 | 分組（類／商家／項目） | 只在上期（商家／項目） | 完整分組伺服器 p50／p95 | 客戶端 p95 | 原始／gzip | `groups=category` 伺服器 p95 | 總覽伺服器 p95 |
|---|---|---|---|---|---|---|---|
| S | 8／31／50 | 0／0 | 2.1／2.4 | 19.3 | 30.9／3.5 KiB | 2.4 | 9.0 |
| M | 8／121／250 | 0／0 | 7.1／**8.9** | 22.2 | 114.2／10.5 KiB | 6.9 | 16.4 |
| L | 8／501／1,200 | 0／0 | 15.6／**16.2** | 32.9 | 497.7／**42.1** KiB | 14.0 | 54.6 |
| L-disjoint | 8／1,023／2,277 | 487／1,037 | 17.5／**19.4** | 47.0 | 1,036.6／**64.3** KiB | 16.2 | 50.1 |

單位 ms。全部低於門檻，不需索引、預聚合或分段載入。L-disjoint 與第 18.3 節兩輪審查（p95 18.7／20.5 ms、gzip 64.3／64.4 KiB）相近。執行紀錄 `test-results/n01-s3c-perf.log`。

### 19.3 重跑結果

| 範圍 | 結果 | 證據 |
|---|---|---|
| 後端整套 | 437 情境：**436 通過、1 失敗**。N01 **73／73**（原 69＋新 4），既有分析（非 N01）7／7。唯一失敗是 `帳單上傳與預覽.feature:90`「預覽後取消」的 After hook 清理 `test-results/fixtures-files` 時 EPERM，業務步驟全部通過；與階段 2 記錄過的同類問題相同，只是發生在另一個情境。單獨重跑 1／1 通過。這不是全綠，根因（Windows 檔案鎖）未查明 | `test-results/n01-s3c-backend-full.json`、`.log`、`n01-s3c-backend-eperm-rerun.log` |
| 單元（cwd 大寫 `D:SumverDesktopweb`） | **27 檔／348 項通過**（336＋12） | `test-results/n01-s3c-checks.log` |
| 型別、ESLint、check:specs | 通過；規格數 408／314 | 同上 |
| 量測 | 1／1 通過，見 19.2 | `test-results/n01-s3c-perf.log` |

前端本輪未重跑：沒有改畫面；舊 `/analysis` 的輸出不變（見 19.1）。隔離資料庫均已刪除，`tsconfig.json`、`next-env.d.ts` 的 SHA-256 與開始前相同。

### 19.4 停止點

C1、C2 完成。第 17.2 節第 6 點的捨入偏差已由本節取代。待複查，**未進入階段 4**；第 18.4 節的 iPhone 驗證輸入（L-disjoint 約 1.01 MiB）留給階段 4。

## 20. 階段 3 收尾獨立複查與核准（2026-11-15）

**結論：C1／C2 關閉，階段 3 通過，可於下一輪開始階段 4；本輪未開始前端實作。** 共用百分比函式保留既有 API 的運算順序，新增負半值／0 值／同月份兩 API 驗收有效；正式量測已具 L-disjoint 與完整原始樣本，沒有新的阻擋項。整套測試的 EPERM、既有浮點行為等追蹤不因本核准而視為解決。

### 20.1 C1／C2 核對

| 項目 | 獨立核對 | 結論 |
|---|---|---|
| C1 共用計算 | 新舊 API 都呼叫 changePercent；運算式仍是 ((current−previous)/previous)×100，再 Math.round 一次；+0 僅使 -0 成為 0，舊 JSON 原本亦為 0。share 是非負占比，改用 roundPercent 不改原金額／分組口徑。 | 符合一致性決策；沒有換算順序或先取整比例 |
| C1 有效回歸 | 新增四個完整月份的兩 API 金額／百分比比對，包含 -2.5 與 -0.5；單元以 Object.is 區分 -0。已核對交付的單元 RED 與改回正負對稱時的兩個後端 RED。 | 本輪獨立 N01 73／73 與單元 348 通過 |
| 契約與生成型別 | 乾淨生成到 test-results/n01-s3c-review.generated.ts 與 src/contracts/api.ts 的 SHA-256 相同；另與先前保存的 n01-stage1-review.generated.ts 比對，差異確為三行百分比註解，沒有型別形狀差異。 | 變更範圍相符 |
| C2 正式變體 | L-disjoint 與 L 同數量、每月名稱分離，會驗 previousOnly > 0 與項目聯集 > 單月 1.5 倍；沿用月淨額／筆數／完整分組正確性與 L 門檻。 | 已納入正式測試，沒有截斷或分段 |
| C2 可追溯性 | 四種規模×full／categoryOnly／overview 都存 server／client 各 20 筆未取整樣本與 raw／gzip bytes。本輪對交付報告與獨立重跑報告重算 p50、p95，與報告值一致。 | 缺口補齊；前次資料另存，未挑較快結果 |

小幅文件勘誤：第 19 節交付資料的 8＋1023＋2277 合計為 **3308** 組，摘要中的 3309 是加總誤差；不影響量測或門檻。獨立重跑因隨機 UUID 決定退款目標，實際為 8＋1030＋2277＝3315 組，保留各輪真實數字。

### 20.2 本輪獨立執行結果

| 檢查 | 結果／證據 |
|---|---|
| N01 後端 | **73 情境／582 步通過**，test-results/n01-s3c-review-backend.json／.log；不是空跑或只有部分步驟 |
| 單元 | **27 檔／348 項通過**，工作目錄大寫 D:\\…\\web |
| 型別、ESLint、check:specs | 通過；規格數 408／314 |
| 更新後正式量測 | **1／1 通過**，test-results/n01-s3c-review-performance.log；當時未同時跑其他測試 |
| 生成型別 | 乾淨生成逐位元組一致，且歷史差異只有三行註解 |

正式量測本輪重跑：

| 規模 | 完整分組伺服器 p95 | category-only p95 | 原始／gzip KiB |
|---|---|---|---|
| S | 2.5ms | 2.4ms | 30.9／3.4 |
| M | 7.3ms | 6.3ms | 114.2／10.5 |
| L | 18.7ms | 15.0ms | 497.7／42.2 |
| L-disjoint | 20.9ms | 16.3ms | 1038.8／64.4 |

均在既定 M 300ms、L 800ms／80KiB 門檻內，不需預聚合、索引或分段載入。交付報告先保存為 `test-results/n01-s3c-review-submitted-performance.json`，本輪另存 `test-results/n01-s3c-review-performance.json`；`n01-s3-perf-run1.json`／`n01-s3c-perf.json` 等歷史證據保留。每次完整 20 筆 server／client 樣本均可重算，不混用各輪較小值。

### 20.3 已知限制與追蹤

1. **舊百分比浮點取整／P3：**本輪接受保留原運算式的相容性取捨。29／40 的精確差率是 -27.5，但既有浮點運算約 -27.500000000000004，結果為 -28；單元已能重現。它影響整數百分比呈現，不改原始金額、退款或差額。日後若修正，兩 API 與其測試／說明須一起評估；階段 4 直接呈現 API 的百分比，不能在前端另算成另一套。第 19 節的 400 組範圍統計為實作輪分析，本輪沒有再次遍歷全部輸入組合。
2. **整套後端 EPERM／既有基礎設施追蹤：**已解析交付的 n01-s3c-backend-full.json，為 N01 73 通過、既有 363 通過／1 失敗。失敗情境「預覽後取消」的 Given／When／Then 都通過，只有 After 清理 fixtures-files 失敗；單獨重跑 log 為 1／1 通過。保留 **436／437、整套未全綠**，本輪沒有重跑整套，也不把根因直接定為防毒或檔案鎖。
3. **前端未在本輪重跑：**沒有新 UI；先前 31 個分析／返回／總覽 N01 RED 仍由階段 4／5 處理。F06 等待與 Vitest 磁碟代號大小寫依第 16 節追蹤，沒有混入本輪修正。
4. **iPhone 與壓縮：**約 1MiB 的聯集回應仍須階段 4 驗 JSON 解析、排序與繪製；伺服器 p95 20.9ms 或離線 gzip 大小不能替代真實手機體驗或正式環境傳輸證據。

兩次獨立 runner（N01、正式量測）的專用資料庫均已標記 dropped=true；tsconfig.json、next-env.d.ts 與複查前 SHA-256 相同。本輪只更新三份 Markdown 與驗證產物，未修改應用程式、契約或正式測試來源。

### 20.4 下一輪僅放行階段 4

依已核准規格／UI_SPEC、原計畫第 3 節及第 6 節的階段 4 實作，不再重做產品定位或擴寫功能：

1. **分析頁：**預設本月單月去向，由伺服器月份／asOf 決定並補明確月份 URL；保留舊趨勢深連結。主摘要／主要下鑽採整月，獨立同期比較列實際日期，含未來日期資料時清楚說明。
2. **分組與狀態：**分類／商家／項目、金額／筆數／增加最多，桌機 8／Compact 3 頂層列、展開／收合與 all URL 狀態；父子／未細分、退款、只有上期、0／負值、占比不可用與未來月份依 API／規格呈現。保留非顏色線索與既有兩種配色／明暗 Token，優先用 Mantine。
3. **網址／資料回饋：**處理呈現選項容錯與非法日期提示、載入／空／錯誤／重試、慢回應不覆蓋新月份、ledger:updated；分析主導覽重新開始與 records 重設訊號獨立，未存確認取消不殘留訊號。
4. **下鑽返回：**用伺服器 filter 組 records URL；returnTo 獨立於日期 from，限安全分析路徑與白名單參數，留在導覽脈絡、不送 records API 或 cursor scope。保留條件、頁次、明細往返／刪除／修改及主導覽清除的 F07 行為；新返回連結 ≥44px。
5. **趨勢唯一必要修正：**結束月份為本月／未來時不顯示完整月比較結論，以伺服器 asOf 判定；保留既有歷史數字與明確的日期／重設政策，不由前端重算財務百分比。
6. **驗證：**將分析與返回相關 N01 前端情境轉綠，重跑既有趨勢／records／F06／F07；320、390、820、1024、1440 與四種配色／明暗、鍵盤、觸控、長名稱／大金額均需實際畫面。以 L-disjoint 約 1MiB 資料分開量解析、初次呈現、切換／排序、展開全部與下鑽返回；實機未驗則明列 pending，不宣稱完整驗收。

開始前依 AGENTS.md 讀相關本地 Next 路由／導覽／cacheComponents 指南，按現有共用設計規範與 UI 可存取名稱契約實作。**完成階段 4 後交付 UI 證據、測試與剩餘 RED，停止複查；階段 5 總覽「花在哪裡」區塊仍未放行。**

## 21. 階段 4 紀錄：分析頁、返回分析與 UI 驗證（2026-11-15，待複查）

**結論：階段 4 範圍的前端 `@N01` 31 個全部通過，既有前端沒有回歸（整套 354／359，5 個失敗全是階段 5 的總覽「花在哪裡」）；verification 47／47 通過。另有一項 P2 待決：約 1 MiB 資料「顯示全部」項目 2,217 列時展開很慢（見 21.4），本輪沒有可交付的修正。階段 5 未開始。**

開始前已讀本地 Next 16.4 文件：`02-guides/preserving-ui-state.md`（Activity、bfcacheId）、`01-getting-started/04-linking-and-navigating.md`（`history.replaceState` 與 router 同步）、`03-api-reference/04-functions/use-router.md`（bfcacheId 只在 push／replace 改變，同頁查詢字串導覽不變）。

### 21.1 變更

| 類別 | 檔案 | 內容 |
|---|---|---|
| 新增 lib | `src/lib/analysis-url.ts` | 第 3.1 節的解析／正規化／產生：單月 month／by／sort／all（預設值不寫進網址）、趨勢 fromMonth＋toMonth 或 `view=trend`；呈現選項錯誤只改回預設，日期錯誤、重複、顛倒或超過 24 個月回 invalid；未來月份 `sort=increase` 改回 amount |
| 新增 lib | `src/lib/spending-sort.ts` | 金額／筆數：本月有事件的組在前、上期才有的組在後；增加最多：依同期差額，同值本月組在前；同值一律以 key 遞增。桌機 8／Compact（≤920px）3 列 |
| 新增 lib | `src/lib/restart-signal.ts`、`src/lib/analysis-restart.ts` | 主導覽重新開始改為工廠，records 與 analysis 各一個訊號，版本與待處理狀態互不影響；`records-restart.ts` 對外介面不變 |
| 修改 lib | `src/lib/detail-return.ts` | 抽出共用安全路徑檢查；新增 `parseAnalysisReturn()`：只收精確 `/analysis`，查詢只留 month／by／sort／all／view／fromMonth／toMonth；明細 `from` 仍不接受分析頁 |
| 新增元件 | `src/components/monthly-spending-view.tsx` | `useMonthlySpending`（請求鍵比對、舊回應丟棄、`ledger:updated`、伺服器本月補進網址後不重抓）、單月摘要、同期比較、花在哪裡、期間錯誤提示 |
| 修改元件 | `src/components/analysis-workspace.tsx` | 模式切換（radiogroup「分析模式」）、bfcacheId＋analysis-restart 為 key 重建、網址以 replaceState 寫入並在路由網址改變時重寫；趨勢只修「月份尚未結束」（以回應 asOf 判定，沒有 asOf 不下結論），並提供「看 N 月同期比較」；趨勢起訖不正確時不送請求 |
| 修改 | `src/app/(ledger)/analysis/page.tsx` | 原樣把查詢參數（含重複）交給 analysis-url |
| 修改 | `src/components/ledger-navigation.tsx`、`src/components/mobile-sheets.tsx` | 桌機側欄與手機「更多」的「分析」經 GuardedLink 的 onNavigate 送出重新開始；未存確認取消時不呼叫，不留訊號 |
| 修改 | `src/app/(ledger)/records/page.tsx`、`src/components/records-workspace.tsx` | returnTo 經 `parseAnalysisReturn` 驗證後存在工作區；寫進頁面網址與明細 from，不進 requestKey（API 與分頁暫存）；頁首「‹ 花費分析」（可存取名稱「返回花費分析」，≥44px）；主導覽重新開始時清除 |
| 樣式 | `src/styles/pages/analysis.css` | 單月去向版面；Compact 下 SegmentedControl、展開、下鑽連結、details 摘要 ≥44px；長名稱換行、金額不換行固定在右側；「上期才有」為外框標籤 |
| 測試 | `tests/domain/analysis-url.test.ts`、`spending-sort.test.ts`、`restart-signal.test.ts`、`detail-return.test.ts`（擴充） | 共 44 項新單元 |
| 驗證 | `tests/verification/monthly-spending-ui.spec.ts` | 截圖矩陣、鍵盤／觸控、約 1 MiB 回應的瀏覽器端量測 |

沒有改伺服器程式、契約、資料模型與既有 feature／步驟定義。

### 21.2 實作細節與偏差（請一併複查）

1. **下鑽 period 判定的 bug（已修）**：第一輪「看上期同期紀錄」失敗，因為 `comparison.previous` 本身有 `month` 欄位，被誤判成整月連結。改為明確的 `{ kind: "month" | "range" }`。
2. **開發模式 effect 重複執行**：「載入失敗後重新載入」第一輪失敗，原因是 dev StrictMode 讓 effect 執行兩次，被攔截的第一個請求被丟棄。比照紀錄頁 `loadSettings`，把請求延到下一個 microtask，被清除的那次不送出。
3. **切回單月時不顯示舊回應**：從趨勢切回單月（或回本月、看同期比較）時清掉上一次結果，新資料回來前顯示骨架。
4. **文案**：單月頁首說明「YYYY 年 M 月整月已記帳支出；不含收入與往來本金」；摘要連結寫成「查看 M 月所有支出 →」（規格寫「本月」，非本月時會誤導）；含未來日期時寫「含本月未來日期的已記帳資料（今天 M/D 之後）」；未來月份註明不提供同期比較，排序不出現「增加最多」；占比不可用時列上顯示「—」並加一行說明。
5. **每列的比較細節**：可見文字為「本期同期紀錄／上期同期紀錄」，可存取名稱帶組名（「看「全聯」本期同期紀錄」），避免與比較區的「看本期同期紀錄」同名。
6. 「增加最多」排序沒有套用「本月組在前」的分區，因為規格 4.2 只對金額／筆數定這條；同差額時才以本月組優先。

### 21.3 測試結果

| 範圍 | 結果 | 證據 |
|---|---|---|
| 前端整套（最終程式） | 359 個：**354 通過、5 失敗**。5 個都是 `總覽頁.feature` 的 `@N01`（階段 5：總覽「花在哪裡」尚未實作）。既有趨勢、紀錄、月曆、退款列、F06、F07 全部通過 | `test-results/n01-s4-frontend-final.log`；較早一次整套（`n01-s4-frontend-full.log`）結果相同 |
| 前端 `@N01` | 36 個：31 通過、5 失敗（同上 5 個）。原 31 個 RED 中，階段 4 範圍的全部轉綠 | `n01-s4-frontend-try3.log` |
| verification | **47／47**：新 UI 3 項、detail-return 18、records-exact-filters 3、records 12、shortcut-source 11 | `n01-s4-verification-final.log` |
| 單元 | **30 檔／392 項**（348＋44），工作目錄大寫 `D:\…\web` | `n01-s4-unit.log` |
| 型別、ESLint、check:specs | 通過；規格數 408／314 | `n01-s4-checks.log` |
| 後端 | **本輪未重跑**：沒有改伺服器程式、契約或後端步驟。第 20 節的 N01 73／73 與整套 436／437（EPERM 未結案）不變，不改寫成全綠 | — |

觀察：一次只選 1 個情境的重跑中，「看本期同期紀錄」在冷啟動伺服器上第一個執行，因 `/records` 首次編譯，步驟讀不到 `GET /records` 回應而失敗（`n01-s4-frontend-try2.log`）；同一情境在其他三次執行都通過。屬步驟等待條件對冷啟動敏感，沒有修改步驟。

### 21.4 UI 驗證與約 1 MiB 量測

畫面（`test-results/verification/n01-s4/`）：320／390／820／1024／1440 × 灰綠／藍橙 × 淺色／深色，共 20 張全頁截圖。每張都檢查：整頁沒有水平溢位、列內容不超出、名稱與金額沒有被截斷（`layout.json`）。另存 320px 商家長名稱與趨勢本月兩張。資料含 98,765,432 大金額、44 字商家、40 字項目、未來日期、只有上期、跨月退款與子類。鍵盤：方向鍵切依據／排序、Enter 展開、Enter 下鑽、Enter 返回，網址與狀態還原；390px 量到的所有控制項都 ≥44px（`touch-targets-390.json`）。

量測資料與第 18.3 節 L-disjoint 同分布（10、11 月各 1,500 筆，名稱各月不重疊，每月 80 筆退款），回應 **1,001 KiB**，分組 8／1,001／2,217。本機 Next dev、桌面 Chromium；cpu4x 是 CDP 4 倍降速的參考值，**不是 iPhone 數字**。全部原始樣本在 `large-response-final.json`。

| 指標（p50／p95，ms） | 桌面 | cpu4x |
|---|---|---|
| fetch（含傳輸） | 51.6／65.5 | 78.7／86.0 |
| JSON.parse | 1.5／2.0 | 8.7／9.3 |
| 回應完成 → 列表出現 | 53.8／56.0 | 478.7／504.5 |
| 切到「項目」 | 103.7／114.0 | 362.1／382.7（n=2） |
| 排序「增加最多」 | 101.6／106.5 | 349.0／361.8（n=2） |
| **展開全部（2,217 列）** | **4,248／4,733** | **31,905／36,093**（n=2） |
| 收合 | 706／1,021 | 3,082／3,131（n=2） |
| 下鑽 → 返回分析 | 486／506 | 2,279／2,494（n=2） |

**P2 待決：「顯示全部」上千列很慢。** 解析與預設 8／3 列都很快；慢在一次掛上 2,217 列（每列 1 個主連結，加上收合中的比較細節 2 個連結）。實驗過兩種做法，都沒有交付：

- 列連結關閉 prefetch：沒有單獨量到改善，且在下面的卡住問題排除前已還原。
- 比較細節第一次展開才產生：展開降到桌面 1,061ms、cpu4x 7,709ms，**但 cpu4x 下鑽 3／3 輪卡住**：伺服器 22ms 內回應 `/records`，用戶端 60 秒內沒有完成導覽，也沒有發出 `GET /records`。還原後 0 次卡住（`large-response-lazy.json` 與最終報告對照，卡住截圖 `stuck-drill-cpu4x-*.png`）。根因未查明。

所以目前保留不截斷、一次全部呈現的做法。建議另開一輪決定：分批呈現／虛擬列表（要先定義對鍵盤、「顯示全部」語意與返回狀態的影響），或先查清延後產生為何讓導覽卡住。iPhone Safari／安裝版的實際體驗仍是 **pending**。

### 21.5 尚存 RED 與停止點

- 前端 `總覽頁.feature` `@N01` 5 個：階段 5（總覽「花在哪裡」），未放行，本輪沒有實作。
- 第 20.3 節追蹤項不變：舊百分比浮點取整（P3）、整套後端 EPERM、Vitest 磁碟代號大小寫。
- 21.4 的 P2 與 iPhone 實機驗證待決。

隔離資料庫均由 runner 建立並刪除。**階段 4 完成，停在此處待複查；階段 5 未開始。**


## 22. 階段 4 獨立複查（2026-11-15）

**結論：單月去向、獨立同期比較、精確下鑽／返回與一般畫面確認符合既定方向；暫不將階段 4 標成驗收完成，階段 5 未放行。** 本輪新增一項已重現的資料更新 P2，並確認原大列表量測混入 trace 成本。下一輪限定收尾 S4-C1／S4-C2，完成後再次停止複查；本輪沒有修改應用程式、契約或正式測試來源。

### 22.1 已確認的交付與驗證範圍

- 審查分析工作區、月資料 hook、排序／網址解析、返回白名單、兩套獨立 restart 訊號及 records 的 returnTo 導覽脈絡。整月與同期日期分開、退款依 API、金額／筆數的本月事件優先與增加最多的真正差額排序一致。
- 確認三項文字／流程偏差可接受：摘要寫「查看 M 月所有支出」；增加最多不強制本月組排前；切模式先顯示骨架。沒有擴充產品範圍。
- 本輪獨立重跑單元 **30 檔／392 項**、型別、ESLint、check:specs（408／314）通過。
- 在專用測試伺服器實際重跑原畫面矩陣及鍵盤兩項：**2／2 通過**，覆蓋 320／390／820／1024／1440 × 兩配色 × 明暗，檢查長名稱／大金額、無水平溢位；方向鍵切依據與排序、Enter 展開／下鑽／返回、390px 44px 目標。檢視手機藍橙 Light、桌面灰綠 Dark 等截圖確認層次與非顏色線索。這是 Chromium 與模擬視窗，未代表實機 Safari、PWA 或完整 WCAG 認證。
- 另補實際「展開兩千多列 → 下鑽 → 返回仍全部展開」及不帶月份的初次載入失敗／重試：功能能完成。效能與競態詳列後兩節。
- 核對交付整套原始 log：前端 **354 通過／5 失敗**，失敗全為階段 5 總覽；verification **47／47**。本輪沒有重新跑整套前端／後端，不能把交付證據稱成本輪獨立重跑；後端原 436／437 的 After EPERM 保留原狀。

本輪證據：test-results/n01-s4-review-unit.log、n01-s4-review-typecheck.log、n01-s4-review-lint.log；UI／初始補查在 n01-s4-review-runtime.log，第二輪在 n01-s4-review-runtime-run2.log，關閉 trace 在 n01-s4-review-clean.log。JSON 與 CPU profile 在 test-results/n01-s4-review/，另有 test-results/n01-s4-review-report-clean.json。

### 22.2 S4-C1／P2：同月份舊回應可覆蓋更新後金額（已確認，成本低）

**位置：** src/components/monthly-spending-view.tsx 的 useMonthlySpending/load（約 38–55 行）。cancelled 只在 key／enabled／attempt 改變或 effect 清除時生效，同一個 effect 內由 ledger:updated 觸發的多次 load 共用 cancelled，沒有最新請求識別。同月不同時間的資料可能互相覆蓋，錯誤回應亦可能覆蓋較新的成功。

**實際重現，非假造 API 金額：**

1. 先載入 11 月摘要 **NT$ 784,510**。
2. 發出一次 ledger:updated，攔住該請求已從真實伺服器取回的舊快照。
3. 在隔離帳本新增一筆 11 月 **777 元**支出，再發 ledger:updated。較新請求回來後畫面正確顯示 **NT$ 785,287**。
4. 放行第 2 步的舊回應，畫面退回 **NT$ 784,510**。月份沒有變，既有 key 比對擋不住。

開啟 trace 與關閉 trace 的兩輪都重現，新增測試均在「新回應顯示後，舊回應不得蓋回」斷言失敗；不是工具 locator 或資料建立失敗。證據為 test-results/n01-s4-review/same-month-race.json、兩輪 error-context 與第二輪 trace；補查來源為 test-results/n01-s4-review-clean.spec.ts 的 review same-month ledger update stale response。

**使用者影響：** 快速記帳或其他更新與仍在進行的同月讀取重疊時，分析會在顯示正確值後退回舊值；資料庫交易沒有遺失，但使用者可能誤認剛才沒有記上，摘要／去向亦不再反映最新資料。

**建議修正：** 每次 load（包括初次、ledger:updated、重試）使用遞增的請求版本，只有最新且未清除的版本能提交 data／error；或以 AbortController 搭配版本防護。保留跨月份 key 保護、伺服器本月補網址的免重抓機制、StrictMode 與卸載保護。

**收尾驗收：** 將補查轉成正式回歸，至少覆蓋同月舊成功晚到、舊失敗晚到、新失敗不得被舊成功蓋掉，及不同月份慢回應、初次本月失敗／重試、切趨勢再回單月。先 RED 再修正、重跑相關單元／前端流程；不改後端數字口徑。

### 22.3 S4-C2／P2：大列表仍慢，但原數字與卡住原因須分離（部分確認，成本中）

**位置：** SpendingGroups 的 state.all ? groups : slice、SpendingRow／Disclosure，以及 tests/verification/monthly-spending-ui.spec.ts 的大量資料量測。展開約 2,215 列會建立 **47,867 個 DOM 元素、6,645 個列內連結、2,215 個 details**；比較內容雖然收合仍已建立，掛載量確實很大。

**先更正證據解讀：**

- 原 verification 設定 trace=retain-on-failure 仍會在執行時記錄快照，通過才丟棄。獨立 expand CPU profile 約 5.58 秒，其中 **3.49 秒（約 62.6% 的取樣時間）在 captureSnapshot 下的 visitNode**；已核對 Playwright coreBundle 的快照程式。這部分不是應用的 React 列呈現。原 4.2／32 秒保留作含追蹤的測試結果，不能直接稱為使用者等待時間。
- 原正式腳本是「展開 → 收合 → 下鑽返回」，因此第 21.4 節的下鑽數字量到的是收合狀態，沒有涵蓋 all=1 的大量返回；且 stuck 只寫入報告，沒有令測試失敗。47／47 不等於每條大量導覽均已成功。
- 本輪先保留 trace 探查，展開 2,215 列後返回約 93 秒；關閉 trace 補查後不再出現此數字。不能把這 93 秒或先前 lazy 實驗的卡住直接認定是應用路由 bug；也不能宣稱 lazy 根因已排除，因為本輪沒有重新套用該實驗。

**關閉 trace 的獨立補量：** 專用隔離資料庫、Next dev、桌面 Chromium；在瀏覽器內用 MutationObserver 與 rAF 後 callback 記錄同一個 React click handler 啟用到完整列呈現，不在計時中用角色 locator 掃描整棵樹。每種速率 3 次原始樣本（第 2 次桌面另採 CPU profile），約 1MiB、2,214 個項目列：

| 指標 | 桌面 | CPU 降速 4 倍 |
|---|---|---|
| 展開全部（3 次原始樣本，ms） | 961.1、941.3、977.8 | 11052.6、9833.1、6435.5 |
| 保持 all=1 下鑽到紀錄（單次，ms） | 964 | 5192 |
| 從紀錄返回 all=1 完整列（單次，ms） | 1148 | 8800 |

兩種速率都返回同月份／項目／all=1，沒有 60 秒導覽停住。關閉 trace 的 CPU profile 不再以 visitNode 為主。組數隨退款目標的隨機 UUID 排序略變，已改成與本輪真實 API 組數比對，不硬寫 2217。原始檔：test-results/n01-s4-review/clean-performance.json、clean-cpu-profile.json、cpu-profile.json、expanded-navigation.json。

**限制：** 這是 Next dev、程式觸發同一 click handler、少樣本的呈現參考；不是正式環境 INP、不是實際觸控或 iPhone Safari，也沒有足夠樣本宣稱穩定 p95。它確認大 DOM 仍有秒級成本，同時確認 trace 明顯放大數字；不能據此直接選定虛擬列表。

**本次決定：先查清／修正量測與卡住重現，不立即引入虛擬列表，也不先改「顯示全部」產品語意。**

下一輪先把正式量測分成兩部分：小資料功能回歸可保留 trace；效能用 trace off、瀏覽器內計時、獨立無並行 runner，涵蓋展開中下鑽／返回、直接 all=1 與重整。不吞掉卡住：失敗也先保存樣本／網路／錯誤，再讓導覽驗收失敗。對 lazy 方案的舊卡住先在無 trace 的同條件重現、核對 URL／RSC／records API／前端錯誤；不能只因伺服器回 200 就推定根因。

再以可行的隔離 production build 或真實手機量測作使用情境依據。若仍需降低列數，**優先提分批呈現的具體方案**（不加套件、所有組可到達、完整合計／排序不變），說明「顯示全部」是否改為「查看全部／每次顯示更多」、鍵盤焦點、讀屏狀態、all／返回與重整保留方式後再確認；不要在這輪默默截斷或變成只有前 N 筆。虛擬列表留給分批方案仍達不到實際需求時評估，不擴成全面重寫。

### 22.4 介面品質與機械掃描

本輪限定階段 4，未執行完整站點無障礙認證。依 impeccable 的技術審查面向，作為本輪範圍的追蹤分數：

| 面向 | 分數／4 | 證據與限制 |
|---|---|---|
| 可及性 | 3 | radio 鍵盤、明確來源／金額文字、44px 手機目標實際通過；未做完整讀屏或 Safari |
| 效能 | 2 | 預設少量列正常，大量掛載仍慢；測量成本須分離 |
| 主題 | 3 | 兩配色／明暗沿用語意 token，截圖矩陣通過；非全站逐像素對比認證 |
| 響應式 | 3 | 五寬度、長名稱／大數字正常，觸控以 390px 模擬驗證；實機未驗 |
| 實作一致性 | 3 | Mantine 與既有殼層／返回模式一致；同月請求競態需補正 |
| 合計 | 14／20 | 一般路徑良好，先完成兩項收尾；不是整體產品評分 |

機械 detector 一次掃描三個畫面來源，21 個 advisory 全為 DESIGN.md 字級／圓角／陰影色清單不一致；已逐類對照，包含大量既有趨勢的 13／22px、圖表小圓角與 tooltip 陰影，以及新增區塊沿用的 13px／膠囊標籤。它們不等於 21 個 UI 錯誤，未發現需本輪擴大重做的重複元件或配色體系。日後可小範圍同步實際 typography／micro-shape 規範；不因 advisory 隨意放大所有文字／圓角。本輪重點仍為 S4-C1／C2。

### 22.5 停止點與下一輪範圍

1. **先修 S4-C1 同月份更新競態**，正式回歸先 RED 後 GREEN，包含新舊失敗／成功交錯。
2. **收尾 S4-C2 正式量測及導覽診斷**，區分 trace 與應用成本、測展開狀態，不先提交虛擬列表或更改展開語意。若需改呈現策略，先交具體方案確認。
3. 重跑單元／型別／ESLint／規格、相關 N01 與 records／F06／F07；整套結果及仍屬階段 5 的 5 個 RED 分開記。修完只停在階段 4 複查，**不開始總覽區塊**。
4. iPhone Safari／安裝版繼續 pending；一般 Web／PWA 驗收不需要 Mac，捷徑簽章 A3 仍需 Mac。EPERM、Vitest 路徑大小寫、F06 等待與舊百分比浮點既有追蹤不順帶結案。

本輪初次補查兩個失敗是審查腳本硬寫組數與 alert 同時命中 Next announcer，已更正並保留第一輪報告，不列產品問題。修正後第二輪為 2 通過／1 失敗，關閉 trace 輪為 1 通過／1 失敗；兩次真正失敗都是 S4-C1。三次 runner 專用資料庫均 dropped=true，tsconfig.json／next-env.d.ts 與複查前 SHA-256 完全相同。只新增審查產物並更新本技術計畫、產品規格、決策紀錄；未修改應用程式。


## 23. 階段 4 收尾：S4-C1 競態修正與 S4-C2 量測校正（2026-11-15，待複查）

**結論：S4-C1 已修正並有正式回歸（先 RED 後 GREEN）。S4-C2 已把效能量測拆到關閉 trace 的獨立 runner，並補上隔離 production build 的量測；關閉 trace 後，eager 與先前的 lazy 版本在任一順序、任一速率都沒有導覽卡住，失敗會保存診斷並讓測試失敗。呈現策略沒有改變：仍是一次全部呈現，沒有虛擬列表，「顯示全部」語意不變。** 停在階段 4 待複查；階段 5 未開始。

### 23.1 S4-C1：只有最新請求能更新畫面

- **修正：** src/components/monthly-spending-view.tsx 的 useMonthlySpending 加上遞增的請求版本（latest ref）。初次載入、ledger:updated 與重試每次送出都取新版本；回應（含 JSON 解析後）只有在版本仍是最新且 effect 未清除時，才能提交 data／error。原本的跨月份 key 比對、伺服器本月補網址後不重抓、microtask 延後（StrictMode）與卸載保護都保留。後端數字口徑沒有變更。
- **正式回歸：** 新增 tests/verification/monthly-spending-race.spec.ts（6 項）。回應一律由真實伺服器取得（route.fetch），測試只控制送達順序，失敗以 500 模擬：
  1. 同月份較早的成功晚到，不得蓋掉新增 777 元後的金額；
  2. 同月份較早的請求晚到時失敗，不得以錯誤提示蓋掉較新的金額；
  3. 較新的請求失敗後，較早的成功晚到不得蓋掉失敗提示；按「重新載入」取得最新金額；
  4. 不同月份：10 月的慢回應晚於 9 月送達，畫面仍是 9 月；
  5. 不帶月份的初次載入失敗後重試：顯示伺服器本月、補上 `?month=2026-11`，總共只有 2 次請求；
  6. 切到趨勢再回單月：切換前送出的同月請求晚到，不得蓋掉回單月後的金額。
- **RED／GREEN：** 修正前 1–3 失敗，都失敗在「舊回應放行後」的斷言（金額退回、出現錯誤提示、失敗提示被舊資料取代）；4–6 原本就通過，作為既有保護的回歸。修正後 6／6 通過。證據為 test-results/n01-s4c1-red.log 與 n01-s4c1-green.log。

### 23.2 S4-C2：量測拆分與校正

**拆分：**

- tests/verification/monthly-spending-ui.spec.ts 只保留小資料功能驗證（畫面矩陣、鍵盤與觸控），可以繼續保留 trace。
- 約 1 MiB 的量測移到 tests/performance/monthly-spending-large.spec.ts，用新的 playwright.performance.config.ts 與 `npm run test:performance` 執行：
  - trace、截圖、錄影全部關閉，單一 worker、不並行；
  - 計時全在瀏覽器內（performance.now、MutationObserver、rAF＋task），點擊在頁內直接觸發同一個 React handler；
  - 判斷列是否呈現時，只排除被 Activity（display:none）或 hidden 隱藏的元素，不呼叫 getClientRects，避免在計時中強制排版。
- **不吞掉卡住：** 每個步驟有時限（桌面 60 秒、cpu4x 120 秒）。逾時或執行環境被硬導覽銷毀時，先保存 stuck-*.json（網址、DOM 統計、近期網路含 RSC 標記與狀態碼、主控台錯誤、頁面錯誤）與截圖，再讓測試失敗，不重試、不挑樣本。

**涵蓋步驟：** 每輪依序量：

1. 初次呈現；
2. 依據切到項目；
3. 排序改為增加最多；
4. 展開全部；
5. 保持展開下鑽第一列；
6. 返回後仍全部展開，並核對網址為 `…&all=1`；
7. 收合；
8. 直接開 all=1；
9. 重新整理 all=1。

另有一項依第 21 節 lazy 實驗卡住時的原順序（展開 → 收合 → 下鑽 → 返回），每種速率 3 輪。

**資料：** 與第 18.3 節 L-disjoint 相同分布，但改量已結束的 **2026-10**（對 2026-09 整月比較）。這樣 dev（測試時鐘 11-25）與 production（真實時鐘）的資料形狀完全相同：回應約 1,058.7 KiB，分類 8 組、商家 1,001 組、項目 2,400 組。展開後約 51,900 個 DOM 元素、7,200 個列內連結、2,400 個 details。組數以每次 API 實際回應為準，沒有硬寫。

**隔離 production build：**

- 設定 PERF_SERVER=production 時，在 runner 建立的隔離資料庫上執行 next build + next start（tests/performance/start-perf-server.ts）。
- 決策 005 不允許正式模式帶 LEDGER_TEST，所以伺服器子程序移除測試模式變數，並把 DATABASE_URL 指向隔離資料庫；資料庫名稱只接受 ledger_verify_<32 hex>，否則直接拒絕。
- 測試程序本身仍以 LEDGER_TEST 連到同一個隔離資料庫建立資料。
- 每次執行結束都由 runner 刪除該資料庫與 distDir。

**結果：** 中位數，括號內為最大值，單位 ms。桌面每種 5 輪，cpu4x 每種 3 輪，各另有 1 輪暖身不計。原始樣本在 JSON 內。

| 指標 | dev 桌面 | dev cpu4x | production 桌面 | production cpu4x |
|---|---|---|---|---|
| JSON.parse | 2.0（2.4） | 10.0（12.5） | 1.8（2.4） | 10.4（12.1） |
| 回應後初次呈現 | 40.9（42.3） | 397（472） | 21.3（23.7） | 118（141） |
| 依據切到項目 | 35.1（38.2） | 205（207） | 13.6（19.8） | 68.5（94.3） |
| 排序增加最多 | 30.6（31.4） | 166（188） | 10.8（15.3） | 63.3（75.2） |
| 展開全部 2,400 列 | 1,162（1,220） | 17,529（17,614） | 714（770） | 4,267（4,505） |
| 保持展開下鑽 | 663（699） | 4,513（4,574） | 512（550） | 2,170（2,614） |
| 返回仍全部展開 | 1,251（1,279） | 9,333（9,340） | 745（780） | 5,012（5,057） |
| 收合 | 124（129） | 804（849） | 85.1（91.7） | 526（555） |
| 直接開 all=1（自導覽開始） | 1,308（1,367） | 9,086（9,094） | 603（612） | 4,049（4,226） |
| 重新整理 all=1（自導覽開始） | 1,361（1,463） | 9,212（9,864） | 634（646） | 4,267（4,308） |

**原卡住順序（展開 → 收合 → 下鑽 → 返回），每格 3 輪的範圍，單位 ms：**

| | 展開 | 收合 | 下鑽 | 返回 |
|---|---|---|---|---|
| dev 桌面 | 1,074–1,128 | 108–120 | 261–274 | 130–151 |
| dev cpu4x | 8,650–9,042 | 1,149–1,209 | 1,485–1,849 | 732–759 |
| production 桌面 | 505–571 | 72–74 | 113–184 | 77–83 |
| production cpu4x | 4,071–4,498 | 515–552 | 374–445 | 255–305 |

**卡住診斷：**

- 關閉 trace 後，eager 版本在 dev 與 production、桌面與 cpu4x、兩種順序中，每個伺服器 32 次、共 64 次下鑽／返回導覽（主流程含暖身桌面 6 輪＋cpu4x 4 輪各 2 次，原順序 6 輪各 2 次）都在時限內完成。全程主控台錯誤與頁面錯誤都是 0，沒有產生任何 stuck 診斷檔。
- 在同條件下暫時套回第 21 節的 lazy Disclosure（只改 Disclosure 那幾行）重跑 dev：兩種順序、兩種速率都沒有卡住，主控台／頁面錯誤也是 0。實驗後已還原成 eager，並以 grep 確認。
- **判讀：** 第 21 節 lazy 實驗的 3／3 卡住，與 22.3 節 trace 開啟時返回約 93 秒，都只在 trace 開啟並以角色 locator 操作時出現。關閉 trace 的同順序沒有重現，所以目前沒有證據指向應用路由錯誤。不過這只是「無法在無 trace 下重現」，沒有在 trace 內逐步追到根因，所以不宣稱根因已確認。

**lazy 對照（dev，僅供決策參考，未交付）：**

- 展開後 DOM 由約 51,900 降到約 27,900，列內連結由 7,200 降到 2,400。
- 展開全部：桌面 1,162 → 875 ms；cpu4x 原順序 8.7–9.0 → 5.4–5.8 秒。
- 返回仍全部展開：桌面 1,251 → 969 ms。

**觀察與限制：**

- 同為 dev cpu4x、同樣 2,400 列，主流程中的展開全部（約 17.5 秒）明顯慢於原順序項目（8.7–9.0 秒）。lazy 的主流程 3 輪也有 4.5／10.1／12.5 秒的大幅變動。兩項的差別在於：主流程先做初次呈現與兩次切換，原順序是直接開項目排序。原因未查，cpu4x 的單一數字應以範圍看待。production 沒有這麼大的差異。
- 這些都是桌面 Chromium 加 CDP 降速，不是實際觸控、INP 或 iPhone Safari；樣本少，不宣稱 p95。production 量測使用真實時鐘，但量的月份已結束，兩邊比較口徑相同。

**目前判斷：** production 桌面展開 2,400 列約 0.7 秒、cpu4x 約 4.3 秒；返回或直接開 all=1 在 cpu4x 約 4–5 秒。預設的 8／3 列與切換、排序都在 0.1 秒內（production 桌面）。是否要改呈現策略，需要實機數字或產品決定：

- 若要降低，依第 22.3 節優先考慮分批呈現；
- lazy Disclosure 是成本最低、不改語意的選項，但需先確認；
- 本輪都沒有交付。

### 23.3 其他變更

- tests/verification/form-danger-readability.spec.ts 的 A4 鍵盤焦點測試原本開 `/analysis` 找「同時顯示收入」Switch。階段 4 把預設改成單月去向後，Switch 只在趨勢模式出現，所以本輪整套 verification 這 4 項（四種配色）失敗。這是階段 4 造成的測試前提失效，不是焦點樣式退化，已改開 `/analysis?view=trend`。第 21 節的 verification 47／47 是子集，沒有包含這個檔，當時沒有發現。
- package.json 新增 `test:performance` 指令。

### 23.4 驗證結果

- 單元：30 檔／392 項通過。型別、ESLint（0 警告）、check:specs（408／314）通過。
- verification 整套 96 項：92 通過、4 失敗，失敗全是 23.3 的 A4。修正後重跑該檔 25／25 通過；其餘檔案沒有變更，沒有再重跑整套。
- 前端整套 359 項：354 通過、5 失敗，失敗全是階段 5 的總覽「花在哪裡」。既有的趨勢、紀錄、月曆、退款列、F06、F07 與階段 4 的 31 個 @N01 情境都通過。
- 效能 runner：dev 2／2、production 2／2、dev lazy 實驗 2／2 通過。
- 後端沒有重跑：沒有修改伺服器、契約或後端步驟。整套 436／437 的 After EPERM 照舊記錄，未結案。

證據：test-results/n01-s4c1-red.log、n01-s4c1-green.log、n01-s4c-unit.log、n01-s4c-checks.log、n01-s4c-verification.log、n01-s4c-a4.log、n01-s4c-frontend.log、n01-s4c2-perf-dev.log、n01-s4c2-perf-production.log、n01-s4c2-perf-dev-lazy.log；量測 JSON 在 test-results/performance/n01-s4-dev／n01-s4-production／n01-s4-dev-lazy/（large-response.json、collapse-then-drill.json）。第一次 production 執行量的是 11 月，真實時鐘下組數不同而失敗；第一次 lazy 結果是 11 月資料，清理目錄時已刪除，所以三組都以 10 月資料重跑，報告只採重跑結果。

**停止點：** 階段 4 收尾完成，停在此處待複查。待決：大列表呈現策略（維持、lazy Disclosure、分批呈現）、iPhone Safari／安裝版實機量測。階段 5 未開始。


## 24. 階段 4 收尾精簡複查（2026-11-15）

**結論：S4-C1 競態修正、S4-C2 量測校正通過，階段 4 本機驗收可結案；iPhone Safari／安裝版維持待驗。下一輪僅放行原定階段 5 總覽區塊，本輪沒有開始實作。**

- **獨立補驗：** 只重跑 monthly-spending-race.spec.ts，6／6 通過（17.2 秒測試執行）；請求版本在 fetch 與 JSON 解析後均檢查，既有跨月／重試／模式切換保護仍通過。證據：test-results/n01-s4-close-review-race.log。
- **證據核對：** 檢查關閉 trace 的獨立設定、隔離 production server、導覽失敗保存證據並報錯，以及展開返回／直接 all=1／重整路徑。dev／production／lazy 的六份原始 JSON 共 84 組摘要，中位數、最大值與樣本數重算一致；production 約 2400 列桌面展開 713.9ms／返回 744.6ms，CPU4x 展開 4266.8ms／返回 5012.2ms，錯誤記錄為 0。本輪不重跑耗時的 build／效能套件，沒有宣稱獨立重現全部 64 次導覽。
- **A4：** 開趨勢頁找收入 Switch 的修正符合新預設；核對該檔重跑 25／25。整套仍如實記為修正前 92／96、修正後僅該檔通過，不合併宣稱整套 96／96。前端交付 354／359 的 5 個 RED 仍全屬階段 5。
- **呈現決定：維持目前 eager、預設 8／3 列與顯示全部。** 暫不交付 lazy、分批或虛擬列表。尚無實機日常資料規模受阻的證據，不為壓力資料的改善擴大本輪成本；大量展開／返回效能另列非阻擋 P2，而非宣稱效能已解決。若 iPhone 在實際使用規模仍明顯卡頓，優先提分批呈現方案，先確認完整組數可到達、鍵盤、URL 與返回語意。lazy 目前只有 dev 對照，不直接視為正式交付。
- **限制：** 原 trace 卡住根因未確認，僅無 trace 下未重現；CPU4x 波動不等於 iPhone。EPERM、Vitest 路徑大小寫、F06 等待與舊百分比浮點追蹤照舊。
- **下一輪：** 依原計畫階段 5 加總覽「花在哪裡」前三分類及分析／下鑽入口、獨立載入失敗回饋；先跑該 5 個 N01 RED 與相鄰總覽／分析流程，不混入 N02／N03 或大列表改造。N01 最終本機結案再依影響範圍集中回歸；實機狀態另列。

本輪只更新審查文件，未修改應用程式／正式測試。隔離 runner 已刪除本次資料庫，tsconfig.json／next-env.d.ts SHA-256 與複查前一致。

## 25. 階段 5 紀錄：總覽「花在哪裡」（2026-11-15，待最後複查）

**結論：總覽「支出與預算」之後新增「花在哪裡」，依第 3.3 節與規格 4.4 實作；`總覽頁.feature` 23／23 通過（含 5 個 N01），相鄰分析／導覽／明細返回與單元測試全綠。整套 `npm run verify` 與 verification 尚未重跑，留待 N01 最終回歸；iPhone 實機未驗。**

### 25.1 應用程式變更

| 動作 | 檔案 | 內容 |
|---|---|---|
| 新增元件 | `src/components/overview-spending.tsx` | 獨立請求 `GET /analysis/month?groups=category`；只取 `inSelectedMonth` 的分類依金額排序取前三（名稱、淨額、消費筆數），每列下鑽 `/records?month=…&recordType=expense＋filter`（不帶 returnTo，`parseAnalysisReturn` 只收 `/analysis`）；標題列「查看花費分析 →」到 `/analysis?month=<所選月份>`；只有退款時顯示「N 月只有退款，淨額 −NT$ …（退款 K 筆）」，消費與退款相抵為 0 時顯示相抵說明；無消費／退款事件時整個區塊不出現；載入中三列同高 Skeleton（`aria-busy`），失敗時區塊內「重試」，不影響月支出與預算 |
| 修改 | `src/components/monthly-spending-view.tsx` | `useMonthlySpending` 新增可選 `groups` 參數（分析頁不傳，請求網址不變）；匯出 `recordsHref`，`returnTo` 改為可選 |
| 修改 | `src/app/(ledger)/overview/overview-client.tsx` | 「支出與預算」後插入區塊，以月份為 key，切月即重新載入，不顯示前一月資料 |
| 修改 | `src/styles/ledger-base.css` | 區塊內距、標題、內容最小高度 132px（載入／失敗／說明與三列同高），沿用 920／640 斷點內距；列樣式共用分析頁 `spending-row` |

撰寫前依 AGENTS.md 讀本地 Next 16.4 資料讀取指南；本區塊是 client component 內的請求，與既有總覽相同模式。契約、後端、DSL 與 feature 未改。

### 25.2 測試步驟同步修正（使用者核准，未改應用程式、未放寬預期）

1. `總覽提示 "…"，淨額顯示為 −…`（`總覽與查詢.steps.ts`）：金額定位原為整頁 `getByText`，新區塊的「購物 −NT$ 200」造成 strict mode 兩個元素；改為在提示段落內定位。金額、支出色與 `GET /overview` 的退款超額／淨額斷言全部保留，未使用 `.first()`。
2. T459 `畫面進入所有紀錄，已套用條件 "…"`：共用點擊步驟只等 API 安靜，不等客戶端導覽提交。讀網址前先 `waitForURL` 到 `/records`。**偏差：** 修正後同一步驟又重現第二個同類競態——條件標籤由網址即可畫出，`GET /records` 回應尚未記錄（「尚未觀察到頁面 API 回應」，總覽整套與連跑各 1 次）；因此另以 `expect.poll` 等到觀察到 `GET /records` 回應再取最後一筆。兩處等待逾時都交給原斷言失敗；未改全域點擊步驟、未加固定 sleep，月份／支出條件、標籤恰等與 API 參數檢查不變。

修正前對照：同一情境連跑 10 次，有新區塊與暫時移除新區塊都是 1 失敗 9 通過，確認是既有間歇失敗而非新區塊回歸（`n01-s5-click-with.log`／`n01-s5-click-without.log`，對照後程式已還原）。

### 25.3 測試結果

| 範圍 | 結果 | 證據 |
|---|---|---|
| `總覽頁.feature`（修正前） | 21／23：5 個 N01 通過；退款提示 strict mode、T459 網址間歇失敗 | `test-results/n01-s5-overview.log` |
| `總覽頁.feature`（只修網址等待） | 22／23：T459 「尚未觀察到頁面 API 回應」 | `n01-s5-overview-r2.log`、`n01-s5-click-r2.log`（9／10） |
| `總覽頁.feature`（最終） | **23／23** | `n01-s5-overview-r3.log` |
| 原間歇失敗情境連跑 10 次（最終） | **10／10** | `n01-s5-click-r3.log` |
| `所有紀錄與分析頁.feature`＋`導覽與版面/` | 121／121（步驟修正前，應用程式為最終版） | `n01-s5-adjacent.log` |
| `明細返回.feature` | 18／18（同上） | `n01-s5-detail-return.log` |
| 單元（Vitest） | 30 檔／392 項通過 | `n01-s5-unit.log` |
| typecheck、ESLint（變更檔）、check:specs | 通過 | `n01-s5-check-specs.log` |

### 25.4 未做與限制

- 未重跑整套前端／後端、`npm run verify` 與 verification（寬度／配色截圖、44px）；新區塊尚無 320–1440 寬度與 Light／Dark 截圖證據。
- 「消費與退款相抵為 0」的說明沒有正式情境覆蓋，只由程式分支實作。
- iPhone Safari／安裝版、既有 EPERM、Vitest 路徑大小寫、F06 等待、舊百分比浮點追蹤照舊。

**停止點：** 階段 5 實作與總覽驗證收尾完成，停在此處待最後複查。


## 26. 階段 5 最後複查（2026-11-15，精簡）

**結論：階段 5 功能與局部 UI 複查通過，沒有新阻擋問題；N01 整體尚未結案。**

- **同步偏差接受：** T459 在網址到達後，條件標籤可先於 records 回應出現，因此再等已記錄 GET /records 屬同一驗證流程的合理同步；未改全域點擊、未加固定 sleep，網址／標籤／API 參數及退款金額／色彩／權威 API 斷言均保留。核對交付總覽 23／23、連跑 10／10，未另重跑這兩套。
- **程式核對：** 總覽獨立 groups=category，僅取所選月前三類；共享 hook 保留 latest／cancelled 防護，新增 groups 依賴；分析頁預設不帶 groups，無改既有請求。總覽分類連到月份支出與分類條件，不帶 analysis 專用 returnTo，符合範圍。
- **獨立 UI 補查 2／2（21.9 秒）：** 320／390／820／1024／1440 × 灰綠／藍橙 × Light／Dark 共 20 張新區塊截圖，無水平溢位，長名稱／98,765,432 元完整；≤920px 的區塊連結均至少 44×44px，鍵盤 Enter 下鑽及分析入口到正確月份。另用真實消費 1000＋退款 1000 核對 API 淨額 0、消費／退款各 1 筆，畫面顯示相抵說明、保留分析入口且不列前三類。此為 Chromium 補查，不代表 iPhone。
- **證據：** test-results/n01-s5-review.log、test-results/n01-s5-review/layout.json、同目錄 overview-*.png／zero-net.png；補查來源 test-results/n01-s5-review.spec.ts。本輪未跑整套、未重測效能，未修改應用程式或正式測試；專用資料庫已 dropped=true，兩份 Next 設定檔雜湊與複查前一致。
- **唯一結案收尾：** 核准補一條「有消費且退款相抵，總覽淨額 0」正式情境（reuse 既有句型／資料，不放寬斷言），可將本輪補查整理進正式 verification；然後依第 6 節做一次最終 npm run verify＋verification 集中驗證，完成後回報，不擴充功能／重開效能診斷。若 verify 因已知 After EPERM 中止，保留實際失敗，分開補跑尚未執行的檢查，不無限重跑已通過部分或把結果拼成整套全綠。
- **保留追蹤：** iPhone Safari／安裝版 pending；大列表 P2 維持現狀；EPERM、Vitest 磁碟大小寫、F06 等待與舊百分比浮點不順帶結案。尚不進 N02／N03。

## 27. N01 結案收尾：零淨額正式情境與最終集中驗證（2026-11-16）

**結論：收尾兩項完成，沒有新增功能或修改應用程式。最終驗證不是整套全綠：後端保留 1 個既有 After EPERM 失敗。iPhone Safari／安裝版未驗，N01 不標記整體完成。**

### 27.1 正式情境

`specs/truth/features/frontend/總覽與查詢/總覽頁.feature`（N01 Rule）新增「消費與退款相抵時說明淨額為零，仍可前往花費分析」：2026-11-03 支出「外套」1,000（購物）、11-05 全額退款 1,000；總覽區塊顯示「消費與退款相抵，淨額 NT$ 0」、前三類表恰為 0 列（同一步驟並確認總覽另發 `groups=category` 請求）、「查看花費分析」進入 2026 年 11 月單月去向。全部沿用既有句型與步驟，未改步驟定義、DSL、契約或應用程式。單跑 1／1 通過（`test-results/n01-final-zero-net.log`）。第 26 節的 UI 補查未併入正式 verification（非必要，避免本輪擴充）。

### 27.2 最終集中驗證（各跑一次，未重跑已通過項目）

| 項目 | 結果 | 證據 |
|---|---|---|
| `npm run verify`：lint、typecheck | 通過 | `test-results/n01-final-verify.log` |
| `npm run verify`：單元（Vitest） | 30 檔／392 項通過 | 同上 |
| `npm run verify`：後端 | **437 情境 436 通過／1 失敗**（2,905 步 2,904 通過）。唯一失敗：`帳單上傳與預覽.feature:5`「主要信用卡十月帳單共 6 列」的 After hook 清理 `test-results/fixtures-files` 時 `EPERM`；業務步驟全過。verify 因 `&&` 在此中止，exit 1 | 同上 |
| `test:frontend`（verify 中止而未執行，分開補跑） | **360／360**（含 N01 總覽 6 例，新零淨額例在內） | `test-results/n01-final-frontend.log` |
| `test:verification` | **96／96** | `test-results/n01-final-verification.log` |

EPERM 情境本輪未單獨重跑，保留實際失敗；不把分段結果拼成「verify 全綠」。

### 27.3 保留追蹤

- iPhone Safari／安裝版實機驗收 pending（N01 整體完成的剩餘條件）。
- 既有 After EPERM（Windows 清理 fixtures-files）、Vitest 磁碟大小寫、F06 等待、舊百分比浮點、大列表 P2 照舊，不順帶結案；尚不進 N02／N03。

### 27.4 最終證據複查（2026-11-16）

核對正式零淨額 feature 與四份 n01-final log：單例 1／1、單元 392／392、前端 360／360、verification 96／96；lint／typecheck 通過。後端 436／437，唯一失敗確在帳單情境的 After cleanupTempFiles／rmSync EPERM，verify exit 1，不能記成全綠。本輪僅核對既有證據，沒有重跑測試或修改應用程式。

**接受本機功能驗收；正式零淨額與最終集中驗證兩項收尾關閉。** N01 的使用者驗收仍待 iPhone Safari／安裝版，EPERM 另作測試基礎設施追蹤，其餘既有項目照舊。本階段停止，不再因這次清理失敗重跑整套或擴充功能，尚不進 N02／N03。
