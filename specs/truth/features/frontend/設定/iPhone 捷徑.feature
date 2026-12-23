Feature: iPhone 捷徑

  @ST-F01
  Rule: 產生設定碼後只顯示這一次，並列入已連結的捷徑

    Example: 第一次產生設定碼
      Given "小安" 正在 "iPhone 捷徑"
      When "小安" 點選 "產生設定碼"
      Then 捷徑區塊顯示這次的設定碼，並說明只會顯示這一次
      And 已連結的捷徑有 1 組，顯示 "尚未使用"

  @ST-F02
  Rule: 用設定碼記過帳後顯示最後使用時間

    Example: 捷徑記過一筆午餐
      Given "小安" 已產生捷徑設定碼
      And "小安" 已用捷徑記下支出 "午餐" 120
      When "小安" 開啟 "iPhone 捷徑"
      Then 已連結的捷徑有 1 組，顯示 "最後使用 11/25 10:00"

  @ST-F03
  Rule: 撤銷後原本的設定碼不能再記帳

    Example: 撤銷唯一一組捷徑
      Given "小安" 已產生捷徑設定碼
      And "小安" 正在 "iPhone 捷徑"
      When "小安" 撤銷第 1 組捷徑並確認
      Then 已連結的捷徑沒有任何一組
      And "小安" 原本的捷徑設定碼已不能記帳

  @ST-F04
  Rule: 網站設定了捷徑下載連結時，提供「加入捷徑」

    Example: 加入捷徑連到 iCloud 分享連結
      Given "小安" 正在 "iPhone 捷徑"
      Then 捷徑區塊的「加入捷徑」連到網站設定的捷徑下載連結
