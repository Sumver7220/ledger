# 日常記帳

我自己在用的記帳網站，桌機和手機都能開，也可以從 iPhone 捷徑或 Apple Pay 記帳。

![本月總覽](docs/images/overview.png)

<p align="center">
  <img src="docs/images/mobile-overview.png" width="32%" alt="手機版的本月總覽">
  <img src="docs/images/mobile-entry.png" width="32%" alt="手機版的記帳表單">
  <img src="docs/images/mobile-analysis-dark.png" width="32%" alt="手機版的分析頁，深色模式">
</p>

<sub>畫面都是假資料。</sub>

## 功能

- 記收入、支出和退款，分類與付款來源可以自訂
- 用 iPhone 捷徑記帳，或在 Apple Pay 付款後自動記下
- 固定支出與分期，到期的列在總覽，按一下就記好
- 月預算、花費分析、[月曆](docs/images/calendar.png)
- [旅行](docs/images/trip.png)：兩個人一起記外幣花費，算出誰該給誰多少
- 信用卡帳單對帳、互相查看帳本、JSON 備份與還原

只支援繁體中文和新台幣（旅行可以記外幣），註冊需要邀請碼。

## 在本機執行

用 Next.js、Mantine、Prisma 和 PostgreSQL 寫的。需要 Node.js 24 與 PostgreSQL。

```sh
npm ci
cp .env.example .env    # 填入資料庫連線與 BETTER_AUTH_SECRET
npx prisma generate
npx prisma migrate deploy
npm run create-user -- <email> <password> <name>
npm run dev
```

開啟 <http://localhost:3000>，用剛建立的帳號登入。

## 文件

- [開發說明](docs/development.md)：指令、測試與推送檢查
- [專案架構](ARCHITECTURE.md)：資料夾怎麼分
- [專案現況](specs/domain.md)：功能規格與變更紀錄
- [更新內容](CHANGELOG.md)

## 授權

[MIT](LICENSE)
