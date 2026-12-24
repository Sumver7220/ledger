# 日常記帳

繁體中文個人記帳工具。包含收支、退款、代墊與往來款、月預算、固定與分期、分析、帳單對帳，以及 JSON 備份／還原。註冊需要邀請碼：已有帳號的人在「設定 → 邀請」產生邀請碼或邀請連結（一次一組、用過即失效、7 天到期），被邀請的人在 `/sign-up` 註冊後有自己獨立的帳本。第一個帳號用 `npm run create-user` 在本機建立。

## 開發環境

- Node.js 24、npm，以及可連線的 PostgreSQL。
- 在本資料夾執行所有指令；規格、API 來源與必要測試原型都包含在專案內。
- 使用 `package-lock.json` 安裝相同相依版本。

PowerShell：

```powershell
npm ci
Copy-Item .env.example .env
```

編輯 `.env` 中的 `DATABASE_URL`、`TEST_DATABASE_URL`、`BETTER_AUTH_SECRET` 與 `BETTER_AUTH_URL`。開發與測試必須使用不同資料庫；一般本機開發的 Better Auth URL 是 `http://localhost:3000`。

```powershell
npx prisma generate
npx prisma migrate deploy
npm run create-user -- <email> <password> <name>
npm run dev
```

尖括號是需要替換的參數，不是指令的一部分。開啟 [本機網站](http://localhost:3000) 登入。遷移會更新 `DATABASE_URL` 的結構；第一次啟動前先建立該 PostgreSQL 資料庫。伺服器登入資料、憑證與 `.env` 不應放進版本控制。

`npm run build` 與 `npm run start` 用於正式模式。正式模式不可設定 `LEDGER_TEST=1`，程式會明確拒絕啟動測試功能。

## 驗證

| 指令 | 用途 |
|---|---|
| `npm run typecheck` | TypeScript 型別檢查。 |
| `npm run lint` | ESLint；不包含 Next 產物與測試輸出。 |
| `npm run test:unit` | 帳務規則、伺服器設定防護與專案架構規範的 Vitest。 |
| `npm run check:specs` | 確認前後端都有 feature 與情境來源，拒絕空規格。印出的數量是情境／大綱數；實際展開的測試數可能較多。 |
| `npm run test:backend` | 後端 BDD：直接呼叫 API 函式、多個程序並行，每次呼叫都比對 OpenAPI 合約。每個程序有自己的資料庫，結束後清理。 |
| `npm run test:backend:http` | 挑幾條後端規則，啟動伺服器真的用 HTTP 跑一次，守住路由、登入與 cookie。 |
| `npm run test:frontend` | 新建獨立資料庫、產生 BDD 測試並執行 Chromium，結束後清理。 |
| `npm run test:verification` | 專項 API／瀏覽器回歸；包含萬筆資料分頁、微秒排序、合計與月曆。 |
| `npm run gen:api` | 從專案內的 OpenAPI 重新產生 `src/contracts/api.ts`。 |
| `npm run check:push` | 推送 `main` 前的檢查：lint、型別、單元、合約產生檔、規格檔與後端 BDD，約 40 秒。 |
| `npm run verify` | 依序執行 lint、型別、單元、後端與前端 BDD。 |

推送 `main` 會部署正式站，所以 `.githooks/pre-push` 會先跑 `check:push`，沒過就擋下；其他分支不檢查。每台電腦要啟用一次：

```powershell
git config core.hooksPath .githooks
```

前端 BDD 太久，不在推送檢查裡，合併前請自己跑。

第一次使用瀏覽器測試前執行 `npx playwright install chromium`。BDD 與專項測試會以 `TEST_DATABASE_URL` 的連線建立 `ledger_verify_<隨機識別>` 資料庫，因此測試資料庫角色需要 `CREATEDB` 權限。沒有權限時會失敗，不會改用開發資料庫或清空既有的測試帳本。

`tests/e2e/shared/db.ts` 的重設只允許 runner 建立的臨時資料庫。不要直接執行 `test:backend:run` 或 `test:frontend:run` 來繞過隔離。正常結束與命令失敗都由 runner 清理資料庫；若整個程序被外部強制結束，可參考 `test-results/db-runs/` 中未標示 dropped 的本次建立記錄，核對後清理，不應刪除既有開發／測試資料庫。

測試伺服器預設使用前端 BDD 3200、專項驗證 3170，`test:backend:http` 使用 3160（`test:backend` 不啟動伺服器）；遇到已占用的埠會拒絕接管不明伺服器。各次測試使用獨立的 `.next-verify-*` 產物，伺服器日誌與報告在 `test-results/`，不需要正式環境的帳號。

只跑部分情境：

```powershell
npm run test:backend -- --tags "@LN-B01 or @LN-B02"
npm run test:frontend -- --grep "所有紀錄月曆"
npm run test:verification -- --grep "calendar"
```

`--` 會把選項傳進測試命令。只有某些測試失敗時，修正後優先重跑相應情境。

## Commit

訊息依 [git-cz](https://github.com/streamich/git-cz) 格式：`type(scope): emoji 標題`，例如 `feat(transactions): 🎸 補記可選任意日期`。執行 `npm run commit` 逐項填寫；type 與 scope 清單在 `changelog.config.js`，跨模組的改動不填 scope。

## iPhone 捷徑記帳

設定頁的「iPhone 捷徑」產生設定碼（每支 iPhone 一組、只顯示一次、可撤銷）。捷徑以設定碼呼叫 `/api/v1/shortcut/*`：手動記帳讀選單後記一筆支出；Apple Pay 刷卡的自動化送來金額、商家與卡片後直接記下。設定碼只能記帳與讀選單，不能讀帳本內容。

捷徑本體由 `npm run build:shortcut` 產生（`build/shortcut/ledger.unsigned.shortcut`），在 Mac 上以 `shortcuts sign` 簽章後分享成 iCloud 連結，填進 `.env` 的 `SHORTCUT_INSTALL_URL`；沒有 Mac 時改在 iPhone 上手動建立。步驟見 [iPhone 捷徑建立說明](docs/iphone-shortcut.md)。

## 規格與目錄

開發前先讀兩份：[專案現況](specs/domain.md) 有功能地圖、共用概念與變更紀錄；[專案架構](ARCHITECTURE.md) 有資料夾怎麼分、誰可以引用誰，以及加新功能的步驟。每條規則有固定 ID（例如 `TX-B01`），掛在 feature 檔的 `Rule:` 上。

- `src/app/`：網址與 API 入口；`src/features/<功能>/`：各功能的畫面、資料庫讀寫與計算；`src/shared/`：共用程式。
- `specs/changes/`：每個需求一份變更紀錄；`specs/rules/` 是產生的規則索引。
- `specs/truth/contracts/`：OpenAPI 入口、各功能路徑與 schemas；型別從這裡產生。
- `specs/truth/features/backend/`、`frontend/`：原始行為規格與 DSL。
- `tests/e2e/`：BDD 步驟、頁面物件與隔離測試工具。
- `tests/domain/`、`tests/scripts/`：計算規則與腳本的單元測試；`tests/architecture/`：檢查程式有沒有遵守專案架構。
- `tests/verification/`：不依賴外部 feature 來源的必要回歸測試。
- `tests/fixtures/prototype/index.html`：匯入測試用唯讀原型；僅由測試瀏覽器在獨立 origin 提供。
- `prisma/`：資料模型與遷移。
- `docs/`：[產品定位](docs/PRODUCT.md)、[畫面規範](docs/DESIGN.md)與 iPhone 捷徑說明。
- `src/styles/ledger-theme.ts`、`tokens.css`、`interface.css`：共用色票與介面規則。

規格與原型來源及本專案的調整記於 [來源說明](specs/SOURCES.md)。

## 紀錄分頁的口徑

列表每頁 50 筆，API 的 `limit` 可設 1–100。使用回應的 `nextCursor` 續頁；同一游標限同帳本與原篩選條件使用。排序依紀錄日期、建立時間、識別、種類降序，保留 PostgreSQL 微秒精度。

`count`、`totals` 與月份的 `days` 都代表完整條件的結果，並非本頁小計。月份資料已完整載入時，月曆可直接使用；月份超過一頁時，日期格仍使用完整日合計，當天明細另以日期範圍查分頁。返回明細前的頁次與捲動位置暫存在目前瀏覽器分頁，依帳號分開。

分頁是即時查詢，不是整段瀏覽期間的凍結快照。其他裝置修改日期或新增紀錄後，可以重新整理查看；完整備份仍應使用原有的 JSON 備份功能。
