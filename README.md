# 日常記帳

自己在用的記帳網站。記帳要快，月底回顧時要看得懂錢花去哪裡。

用 Next.js、React、TypeScript 與 PostgreSQL 開發，桌機和手機都能用，也能從 iPhone 捷徑或 Apple Pay 直接記帳。

![本月總覽：預算剩餘、花在哪裡、待處理的固定支出與最近的紀錄](docs/images/overview.png)

<p align="center">
  <img src="docs/images/mobile-overview.png" width="32%" alt="手機版的本月總覽">
  <img src="docs/images/mobile-entry.png" width="32%" alt="手機版的記帳表單">
  <img src="docs/images/mobile-analysis-dark.png" width="32%" alt="手機版的分析頁，深色模式">
</p>

<sub>畫面都是假資料。</sub>

## 可以做什麼

- **記帳**：收入、支出與退款；常用的分類、付款來源可以自訂和排序。
- **自動記帳**：用 iPhone 捷徑手動記，或在 Apple Pay 付款後自動記下。
- **固定與分期**：房租、訂閱、分期付款會列在總覽的待處理，按一下就記好。
- **預算與分析**：這個月還能花多少、每天可花多少、和上個月同期比較、半年趨勢。
- **旅行分帳**：兩個人一起記外幣花費，自動換算台幣、同步到兩邊的帳本，並算出誰該給誰多少。
- **其他**：信用卡帳單對帳、互相唯讀查看帳本、JSON 備份與還原。

<details>
<summary>更多畫面</summary>

**分析**

![分析頁：分類占比與上月同期比較](docs/images/analysis.png)

**月曆**

![所有紀錄的月曆檢視](docs/images/calendar.png)

**旅行**

![旅行頁：外幣花費、各自負擔與結算](docs/images/trip.png)

</details>

## 開發上的重點

**規格先行，而且規格會執行。** 800 多條規則用 Gherkin 寫成，每條有固定的 ID 和至少一個例子，直接當測試跑。例如：

```gherkin
@TX-B61
Rule: 以舊版本修改同一筆資料時被拒絕且不覆寫他處的修改

  Example: 電腦已把晚餐改為 280 後手機以舊版本改為 300
    Given "小安" 有 2026-11-05 的支出 "晚餐" 250，分類 "餐飲"
    And 手機讀到 "晚餐" 之後，電腦已把它改為 280
    When "小安" 在手機以讀到的版本把 "晚餐" 改為 300
    Then 這次操作被拒絕，錯誤是 "資料已被其他入口更新"
```

每個需求也留一份[變更紀錄](specs/changes/)，寫明改了哪些規則、為什麼改。

**帳不能記錯。** 網路不穩而重送時不會重複入帳；兩台裝置同時改同一筆時，後改的會被擋下，不會默默蓋掉；月份與「今天」一律依台北時間計算。

**API 合約是正本。** 型別由 OpenAPI 產生，後端測試的每次呼叫都會比對回應是否符合合約。

**架構規範由測試把關。** 程式依功能分資料夾，每個功能再分成畫面、伺服器與純計算三層。引用方向錯誤或互相繞圈時，測試會失敗。詳見 [ARCHITECTURE.md](ARCHITECTURE.md)。

**測試跑得快，才會常跑。** 後端近 600 個情境用多個程序並行，每個程序有自己的資料庫，從約 6 分鐘降到約 20 秒，所以能放進推送前的檢查。[怎麼做到的](specs/changes/2026-12-23-fast-backend-tests.md)

## 使用的技術

| | |
|---|---|
| 前端 | Next.js 16（App Router）、React 19、Mantine 9 |
| 後端 | Next.js Route Handlers、Prisma 7、PostgreSQL、Better Auth、Zod |
| 測試 | Cucumber（後端 BDD）、Playwright（前端 BDD）、Vitest（單元） |
| 部署 | Vercel |

## 在本機執行

需要 Node.js 24 與 PostgreSQL。

```sh
npm ci
cp .env.example .env    # 填入資料庫連線與 BETTER_AUTH_SECRET
npx prisma generate
npx prisma migrate deploy
npm run create-user -- <email> <password> <name>
npm run dev
```

開啟 <http://localhost:3000>，用剛建立的帳號登入。網站採邀請制，之後的帳號要用設定頁產生的邀請碼註冊。

測試、推送檢查與 commit 格式見[開發說明](docs/development.md)。

## 文件

- [專案現況](specs/domain.md)：功能地圖、共用概念與變更紀錄
- [專案架構](ARCHITECTURE.md)：資料夾怎麼分、誰可以引用誰
- [產品定位](docs/PRODUCT.md)與[畫面規範](docs/DESIGN.md)
- [更新內容](CHANGELOG.md)

## 授權

[MIT](LICENSE)
