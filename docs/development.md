# 開發說明

怎麼安裝見 [README](../README.md#在本機執行)。這份寫安裝之後的事：測試、推送前的檢查、commit 格式與各資料夾的用途。

## 環境設定

- Node.js 24、npm，以及可連線的 PostgreSQL。用 `npm ci` 安裝和 `package-lock.json` 相同的版本。
- `.env` 要填 `DATABASE_URL`、`TEST_DATABASE_URL`、`BETTER_AUTH_SECRET` 與 `BETTER_AUTH_URL`。開發與測試必須使用不同資料庫。
- 剛 clone 下來、還沒執行過 `npm run dev` 時，先跑一次 `npx next typegen`，型別檢查才找得到 Next 產生的型別。
- 第一次啟動前先建立 `DATABASE_URL` 指向的資料庫；`npx prisma migrate deploy` 會更新它的結構。
- 註冊需要邀請碼。第一個帳號用 `npm run create-user -- <email> <password> <name>` 建立，之後在「設定 → 邀請」產生邀請碼（一次一組、用過即失效、7 天到期）。
- `npm run build` 會先套用資料庫遷移再建置，`npm run start` 啟動正式模式。正式模式設定 `LEDGER_TEST=1` 時會拒絕啟動，避免測試功能外露。

## 指令

| 指令 | 用途 |
|---|---|
| `npm run typecheck` | TypeScript 型別檢查。 |
| `npm run lint` | ESLint。 |
| `npm run test:unit` | 計算規則、伺服器設定防護與專案架構規範的 Vitest。 |
| `npm run check:specs` | 確認前後端都有 feature 與情境來源，拒絕空規格。 |
| `npm run test:backend` | 後端 BDD：直接呼叫 API 函式、多個程序並行，每次呼叫都比對 OpenAPI 合約。 |
| `npm run test:backend:http` | 挑幾條後端規則，啟動伺服器真的用 HTTP 跑一次，守住路由、登入與 cookie。 |
| `npm run test:frontend` | 前端 BDD，用 Chromium 操作畫面。 |
| `npm run test:verification` | 專項回歸：萬筆資料分頁、微秒排序、切換頁面、大金額版面等。 |
| `npm run verify` | 依序執行 lint、型別、單元、後端與前端 BDD。 |
| `npm run check:push` | 推送 `main` 前的檢查：lint、型別、單元、合約產生檔、規格檔、私人內容與後端 BDD。 |
| `npm run check:private` | 檢查檔案裡有沒有金鑰、密碼、電腦路徑、信箱等不該公開的內容。 |
| `npm run gen:api` | 從 OpenAPI 重新產生 `src/contracts/api.ts`。 |
| `npm run screenshots` | 用假資料重拍 README 的畫面，存到 `docs/images/`。 |

只跑部分情境時，用 `--` 把選項傳進測試命令：

```sh
npm run test:backend -- --tags "@LN-B01 or @LN-B02"
npm run test:frontend -- --grep "所有紀錄月曆"
npm run test:verification -- --grep "calendar"
```

## 測試資料庫

第一次使用瀏覽器測試前執行 `npx playwright install chromium`。

- BDD、專項測試與截圖會透過 `TEST_DATABASE_URL` 建立 `ledger_verify_<隨機識別>` 資料庫，結束後清理。測試用的資料庫角色需要 `CREATEDB` 權限；沒有權限時會失敗，不會改用開發資料庫。
- 不要直接執行 `test:backend:run` 或 `test:frontend:run`，它們不會建立獨立的資料庫。
- 程序被強制結束時，可能留下沒清掉的資料庫。`test-results/db-runs/` 記錄了每次建立的名稱，核對未標示 dropped 的再刪除。
- 測試伺服器的埠：前端 BDD 3200、截圖 3190、專項 3170、`test:backend:http` 3160。埠被占用時會停下來，不會接管不明的伺服器。

## 推送

每台電腦要啟用一次：

```sh
git config core.hooksPath .githooks
```

- 推送**任何**分支或 tag 前，會檢查這次新增的每個 commit 有沒有私人內容，加了又刪掉的也算。
- 推送 `main` 會部署正式站，所以另外要通過 `check:push`。
- 前端 BDD 時間較長，不在推送檢查裡，合併前請自己跑。

不想公開的字詞（名字、帳號）可以寫在 `.git/info/private-words`，一行一個。這個檔案只留在本機，不會進版控。

## Commit

訊息依 [git-cz](https://github.com/streamich/git-cz) 格式：`type(scope): emoji 標題`，例如 `feat(transactions): 🎸 補記可選任意日期`。執行 `npm run commit` 逐項填寫；type 與 scope 清單在 `changelog.config.js`，跨模組的改動不填 scope。

## 目錄

`src/` 的分法與引用規範見 [專案架構](../ARCHITECTURE.md)。其他資料夾：

| 位置 | 內容 |
|---|---|
| `specs/domain.md` | 功能地圖、共用概念與變更紀錄，開發前先讀這份 |
| `specs/truth/features/` | 規則正本（Gherkin）與各模組的句型 |
| `specs/truth/contracts/` | API 合約正本（OpenAPI） |
| `specs/changes/` | 每個需求一份變更紀錄 |
| `specs/rules/` | 規則索引，由工具產生 |
| `prisma/` | 資料模型與遷移 |
| `tests/e2e/` | BDD 步驟、頁面物件與隔離測試工具 |
| `tests/verification/`、`tests/performance/` | 專項回歸與效能測試 |
| `tests/architecture/` | 檢查程式有沒有遵守專案架構 |
| `tests/fixtures/prototype/` | 匯入測試用的唯讀原型網頁 |
| `docs/` | [產品定位](PRODUCT.md)、[畫面規範](DESIGN.md)、[iPhone 捷徑](iphone-shortcut.md) |

規格最早的來源與當時的調整記於 [來源說明](../specs/SOURCES.md)。

## iPhone 捷徑

設定頁的「iPhone 捷徑」產生設定碼：每支 iPhone 一組、只顯示一次、可撤銷，而且只能記帳與讀選單，不能讀帳本內容。捷徑用它呼叫 `/api/v1/shortcut/*`。

捷徑本體由 `npm run build:shortcut` 產生，在 Mac 上簽章後分享成 iCloud 連結，填進 `.env` 的 `SHORTCUT_INSTALL_URL`。沒有 Mac 時可以在 iPhone 上手動建立，步驟見 [iPhone 捷徑建立說明](iphone-shortcut.md)。

## 紀錄分頁的口徑

- 列表每頁 50 筆，API 的 `limit` 可設 1–100，用回應的 `nextCursor` 續頁。同一個游標只能搭配同一本帳本與相同的篩選條件。
- 依紀錄日期、建立時間、識別、種類降序排列，保留 PostgreSQL 的微秒精度。
- `count`、`totals` 與月份的 `days` 是完整條件的結果，不是本頁小計。月份超過一頁時，月曆的日期格仍用完整日合計，當天明細另外查詢。
- 分頁是即時查詢，不是凍結的快照。其他裝置改了資料後，重新整理就會看到。
