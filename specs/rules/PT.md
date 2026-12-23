<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# PT 互相查看：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| PT-B01 | 開放的畫面，看到的內容和對方自己看到的一樣（沒有往來款時） | [查看對方帳本.feature](../truth/features/backend/互相查看/查看對方帳本.feature) | 3 | 0 |
| PT-B02 | 往來款不開放 | [查看對方帳本.feature](../truth/features/backend/互相查看/查看對方帳本.feature) | 3 | 0 |
| PT-B03 | 查看時不能改動對方的帳本 | [查看對方帳本.feature](../truth/features/backend/互相查看/查看對方帳本.feature) | 2 | 0 |
| PT-B04 | 沒有配對的人看不到 | [查看對方帳本.feature](../truth/features/backend/互相查看/查看對方帳本.feature) | 1 | 0 |
| PT-B05 | 自己的記帳一律記在自己的帳本 | [查看對方帳本.feature](../truth/features/backend/互相查看/查看對方帳本.feature) | 1 | 0 |
| PT-B06 | 產生的配對邀請碼 24 小時後到期，重新產生會作廢舊的 | [配對與解除.feature](../truth/features/backend/互相查看/配對與解除.feature) | 2 | 0 |
| PT-B07 | 輸入對方的邀請碼後，雙方立刻互相查看，邀請碼即失效 | [配對與解除.feature](../truth/features/backend/互相查看/配對與解除.feature) | 3 | 0 |
| PT-B08 | 邀請碼不正確、已失效或是自己的，不會配對 | [配對與解除.feature](../truth/features/backend/互相查看/配對與解除.feature) | 5 | 0 |
| PT-B09 | 一個帳號同時只能和一個人互相查看 | [配對與解除.feature](../truth/features/backend/互相查看/配對與解除.feature) | 2 | 0 |
| PT-B10 | 任一方都可以解除，解除後雙方都看不到對方的帳本 | [配對與解除.feature](../truth/features/backend/互相查看/配對與解除.feature) | 4 | 0 |
| PT-F01 | 產生的邀請碼顯示到期時間，可以複製 | [互相查看設定.feature](../truth/features/frontend/互相查看/互相查看設定.feature) | 1 | 0 |
| PT-F02 | 輸入對方的邀請碼後顯示正在互相查看的對象 | [互相查看設定.feature](../truth/features/frontend/互相查看/互相查看設定.feature) | 2 | 0 |
| PT-F03 | 邀請碼錯誤時說明原因，保留輸入內容 | [互相查看設定.feature](../truth/features/frontend/互相查看/互相查看設定.feature) | 1 | 0 |
| PT-F04 | 解除前要確認，解除後回到可以配對的狀態 | [互相查看設定.feature](../truth/features/frontend/互相查看/互相查看設定.feature) | 2 | 0 |
| PT-F05 | 切換後看到對方的紀錄，並標示唯讀 | [查看對方帳本.feature](../truth/features/frontend/互相查看/查看對方帳本.feature) | 2 | 0 |
| PT-F06 | 唯讀時不出現任何改動資料的操作 | [查看對方帳本.feature](../truth/features/frontend/互相查看/查看對方帳本.feature) | 4 | 0 |
| PT-F07 | 隨時可以回到自己的帳本 | [查看對方帳本.feature](../truth/features/frontend/互相查看/查看對方帳本.feature) | 1 | 0 |
| PT-F08 | 查看中被對方解除時，回到自己的帳本並說明 | [查看對方帳本.feature](../truth/features/frontend/互相查看/查看對方帳本.feature) | 1 | 0 |
