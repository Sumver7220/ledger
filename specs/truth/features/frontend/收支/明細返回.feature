Feature: 從明細返回原情境

  Background:
    Given "小安" 有 2026-11-05 的支出 "晚餐" 280，分類 "餐飲"
    And "小安" 有 2026-10-12 的支出 "午餐" 150，分類 "餐飲"

  @TX-F21
  Rule: 從所有紀錄進入明細，返回時保留搜尋、月份與記帳來源等條件

    Example: 在全部月份搜尋午餐後返回
      Given "小安" 從 "/records?month=all&q=午餐" 開啟 "午餐" 的明細頁
      Then 明細頁的返回連結是 "所有紀錄"
      When "小安" 點選 "返回所有紀錄"
      Then 畫面回到網址 "/records?month=all&q=午餐"
      And 所有紀錄列表有 "午餐"
      And 所有紀錄列表沒有 "晚餐"

    Example: 自訂期間與記帳來源條件完整往返
      Given "小安" 從 "/records?from=2026-10-01&to=2026-10-31&channel=web&q=午餐" 開啟 "午餐" 的明細頁
      When "小安" 點選 "返回所有紀錄"
      Then 畫面回到網址 "/records?from=2026-10-01&to=2026-10-31&channel=web&q=午餐"
      And 所有紀錄列表有 "午餐"

  @TX-F22
  Rule: 返回會取代明細這筆歷史紀錄

    Example: 返回後按瀏覽器上一頁不會回到明細
      Given "小安" 從 "/records?month=all&q=午餐" 開啟 "午餐" 的明細頁
      When "小安" 點選 "返回所有紀錄"
      Then 瀏覽器上一頁不會回到 "午餐" 的明細頁

  @TX-F23
  Rule: 從所有紀錄修改後返回，列表顯示新內容

    Example: 從全部月份修改午餐的項目
      Given "小安" 從 "/records?month=all" 點選 "午餐" 的修改
      Then 明細頁開啟 "午餐" 的編輯表單
      When "小安" 點選 "取消"
      And "小安" 把項目改為 "商務午餐"、備註改為 "客戶" 並儲存
      And "小安" 點選 "返回所有紀錄"
      Then 畫面回到網址 "/records?month=all"
      And 所有紀錄列表有 "商務午餐"

  @TX-F24
  Rule: 刪除後回到原情境，上一頁不會回到已刪明細

    Example: 在搜尋結果中刪除午餐
      Given "小安" 從 "/records?month=all&q=午餐" 開啟 "午餐" 的明細頁
      When "小安" 點選 "刪除"
      And "小安" 點選 "確認刪除"
      Then 畫面回到網址 "/records?month=all&q=午餐"
      And 所有紀錄列表沒有 "午餐"
      And 瀏覽器上一頁不會回到 "午餐" 的明細頁

  @TX-F25
  Rule: 直接開啟明細時，返回該交易所在月份的所有紀錄

    Example: 以網址直接開啟十月的午餐
      Given "小安" 正在 "午餐" 的明細頁
      Then 明細頁的返回連結是 "所有紀錄"
      When "小安" 點選 "返回所有紀錄"
      Then 畫面回到網址 "/records?month=2026-10"

  @TX-F26
  Rule: 不允許的返回目標一律忽略，改用預設

    Example: 返回目標是外部網址
      Given "小安" 以返回目標 "https://example.com/records" 開啟 "晚餐" 的明細頁
      When "小安" 點選 "返回所有紀錄"
      Then 畫面回到網址 "/records?month=2026-11"

    Example: 返回目標是另一筆明細
      Given "小安" 以返回目標 "/records/abc" 開啟 "晚餐" 的明細頁
      When "小安" 點選 "返回所有紀錄"
      Then 畫面回到網址 "/records?month=2026-11"

  @TX-F27
  Rule: 從總覽進入的明細返回總覽的原月份

    Example: 從十月總覽的最近紀錄進入
      Given "小安" 從 "/overview?month=2026-10" 開啟 "午餐" 的明細頁
      Then 明細頁的返回連結是 "本月總覽"
      When "小安" 點選 "返回本月總覽"
      Then 畫面回到網址 "/overview?month=2026-10"

  @TX-F28
  Rule: 有未儲存的修改時返回，先用站內對話框確認

    Example: 改了金額沒儲存就返回
      Given "小安" 從 "/records?month=all&q=午餐" 開啟 "午餐" 的明細頁
      When "小安" 把金額改成 999 但不儲存，點返回連結
      Then 站內對話框詢問 "還有尚未儲存的修改"
      When "小安" 在對話框選 "留下繼續編輯"
      Then 仍在 "午餐" 的明細頁，金額欄位是 999
      When "小安" 點選 "返回所有紀錄"
      And "小安" 在對話框選 "先離開"
      Then 畫面回到網址 "/records?month=all&q=午餐"

  @TX-F29
  Rule: 主導覽的所有紀錄是重新開始，不沿用明細出發前的條件

    Example: 從十月的搜尋結果進明細後點主導覽，連續兩次
      Given "小安" 從 "/records?month=2026-10&q=午餐" 開啟 "午餐" 的明細頁
      When "小安" 點選主導覽的 "所有紀錄"
      Then 所有紀錄回到本月，沒有搜尋與其他條件
      Given "小安" 從 "/records?month=2026-10&q=午餐" 開啟 "午餐" 的明細頁
      When "小安" 點選主導覽的 "所有紀錄"
      Then 所有紀錄回到本月，沒有搜尋與其他條件

  # ── N01 返回花費分析（returnTo）────────────────────────────────────

  @N01
  @TX-F30
  Rule: 帶返回分析的紀錄頁經明細往返後，保留精確條件、頁次與返回連結

    Example: 商家條件第 2 頁進入明細再返回
      Given "小安" 在 2026-11-20 有 55 筆商家 "全聯" 的支出 "日用品"，每筆 10
      When "小安" 以網址 "/records?month=2026-11&recordType=expense&merchant=全聯&returnTo=%2Fanalysis%3Fmonth%3D2026-11%26by%3Dmerchant" 開啟所有紀錄
      And "小安" 在所有紀錄翻到第 2 頁
      And "小安" 在所有紀錄開啟 "日用品 1" 的明細
      And "小安" 點選 "返回所有紀錄"
      Then 所有紀錄在第 2 頁，列出 "日用品 1"
      And 條件標籤顯示 "2026 年 11 月"、"支出"、"商家：全聯"，且每個標籤都可移除
      And 所有紀錄有返回連結 "花費分析"，回到 "/analysis?month=2026-11&by=merchant"

    Example: 主導覽「所有紀錄」清除精確條件與返回分析
      When "小安" 以網址 "/records?month=2026-11&recordType=expense&merchant=全聯&returnTo=%2Fanalysis%3Fmonth%3D2026-11" 開啟所有紀錄
      Then 條件標籤顯示 "2026 年 11 月"、"支出"、"商家：全聯"，且每個標籤都可移除
      And 所有紀錄有返回連結 "花費分析"，回到 "/analysis?month=2026-11"
      When "小安" 點選主導覽的 "所有紀錄"
      Then 所有紀錄回到本月，沒有搜尋與其他條件
      And 所有紀錄沒有返回分析的連結

  @N01
  @TX-F31
  Rule: 返回分析的目標只接受本站分析頁

    Example: 有效的分析頁目標顯示返回連結
      When "小安" 以網址 "/records?month=2026-11&returnTo=%2Fanalysis%3Fmonth%3D2026-10%26sort%3Dincrease" 開啟所有紀錄
      Then 所有紀錄有返回連結 "花費分析"，回到 "/analysis?month=2026-10&sort=increase"

    Scenario Outline: 返回目標是 <說明>
      When "小安" 以網址 "/records?month=2026-11&returnTo=<目標>" 開啟所有紀錄
      Then 所有紀錄沒有返回分析的連結

      Examples:
        | 說明         | 目標                                 |
        | 外部網址     | https%3A%2F%2Fexample.com%2Fanalysis |
        | 協定相對網址 | %2F%2Fexample.com%2Fanalysis         |
        | 其他頁面     | %2Frecords%3Fmonth%3D2026-11         |
        | 含反斜線     | %2Fanalysis%5Cevil                   |
