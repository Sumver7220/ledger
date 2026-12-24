# 專案架構

程式碼照功能分資料夾，和 [規格](specs/domain.md) 用同一套分類：看到規則 `TR-B01`，就到 `src/features/trips/` 找程式。

## 資料夾

```
src/
  app/                  網址與 API 入口，只負責接收和回應
  features/<功能>/
    ui/                 畫面，以及只有畫面用到的工具
    server/             讀寫資料庫
    domain/             純計算，不碰資料庫和畫面
  shared/
    ui/ server/ domain/ 兩個以上功能共用、而且不屬於任何一個功能的東西
  contracts/            由 API 合約產生的型別，不手改
  generated/            由資料庫結構產生的程式，不手改
  styles/               樣式；載入順序在 app/globals.css
```

用不到的子資料夾不建。

## 功能與規格模組

| 規格模組 | `src/features/` |
| -------- | --------------- |
| TX 收支、RF 退款 | `transactions` |
| LN 往來 | `debts` |
| PL 固定與分期 | `plans` |
| BL 帳單對帳 | `statements` |
| BG 預算 | `budgets` |
| OV 總覽與查詢 | `reports` |
| PT 互相查看 | `partners` |
| TR 旅行 | `trips` |
| SC 捷徑 | `shortcut` |
| ST 設定 | `settings` |
| IM 資料匯入與備份 | `data-transfer` |
| NV 導覽與版面 | `navigation` |
| LG 登入、SU 註冊 | `auth` |

## 一個請求怎麼走

```
畫面 features/<功能>/ui
  → shared/ui/api.ts               帶上正在看的帳本，統一處理登入過期、斷線與逾時
  → app/api/v1/…/route.ts          檢查輸入
  → shared/server/access           確認登入、決定用哪本帳本
  → features/<功能>/server         在資料庫交易裡讀寫
  → features/<功能>/domain         計算與判斷規則
```

## 規範

1. **API 檔案保持單薄**：只檢查輸入、呼叫功能的 `server/`、回傳結果，不直接操作資料庫。需要兩個功能合作時，在這裡串起來。
2. **`ui/` 和 `server/` 互不引用**：畫面只透過 API 拿資料。兩邊都要用的規則放 `domain/`。
3. **`domain/` 只引用 `domain/`**：不需要資料庫和瀏覽器就能測試。
4. **引用只能往裡走**：`app` → `features` → `shared`，不能反過來。
5. **功能之間可以引用，但只能單向**，不能繞圈。快要繞圈時，把共用的部分移到 `shared/`，或改由 API 檔案串接。
6. **畫面要資料一律用 `api()`**，不直接呼叫 `fetch`。
7. **先放功能裡，第二個功能要用時才搬到 `shared/`**。
8. **檔案超過 300 行時**，檢查它是不是做了兩件以上的事。

1–5 由 `tests/architecture/imports.test.ts` 檢查，6 由 ESLint 檢查，推送 `main` 前都會跑。7、8 靠審查。

## 加一個新功能

1. 先寫規格：在 `specs/changes/` 開一份變更，再把規則寫進 `specs/truth/features/`。
2. 改 API 合約或資料庫結構，重新產生型別。
3. 在 `src/features/<功能>/` 加上需要的 `domain/`、`server/`、`ui/`。
4. 在 `src/app/` 加上網址與 API 入口。
5. 新的規格模組要加到上面的對照表。
