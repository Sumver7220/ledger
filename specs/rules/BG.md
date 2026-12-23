<!-- 由 spec-rule-index.mjs 產生，不要手改；改規則請改規則檔後重新產生 -->

# BG 預算：規則索引

| ID | 規則 | 規則檔 | 例子 | 單元測試 |
| --- | --- | --- | --- | --- |
| BG-B01 | 修改某月預算不改動其他月份 | [月預算設定.feature](../truth/features/backend/預算/月預算設定.feature) | 1 | 0 |
| BG-B02 | 修改新月份預算不改變上月的預算使用 | [月預算設定.feature](../truth/features/backend/預算/月預算設定.feature) | 1 | 0 |
| BG-B03 | 分類預算合計大於總支出預算時仍儲存並提醒 | [月預算設定.feature](../truth/features/backend/預算/月預算設定.feature) | 1 | 0 |
| BG-B04 | 分類預算只能指向支出分類 | [月預算設定.feature](../truth/features/backend/預算/月預算設定.feature) | 1 | 0 |
| BG-B05 | 支出預算金額不得為負數 | [月預算設定.feature](../truth/features/backend/預算/月預算設定.feature) | 1 | 0 |
| BG-B06 | 支出預算 0 是有設定，與未設定分開保存 | [月預算設定.feature](../truth/features/backend/預算/月預算設定.feature) | 1 | 0 |
| BG-B07 | 清空預算 0 的分類後變回未設定 | [月預算設定.feature](../truth/features/backend/預算/月預算設定.feature) | 1 | 0 |
| BG-B08 | 複製上月後目標月份得到與上月相同的設定 | [複製上月預算.feature](../truth/features/backend/預算/複製上月預算.feature) | 1 | 0 |
| BG-B09 | 上月沒有預算時不能複製 | [複製上月預算.feature](../truth/features/backend/預算/複製上月預算.feature) | 1 | 0 |
| BG-B10 | 目標月份已有設定時不能複製 | [複製上月預算.feature](../truth/features/backend/預算/複製上月預算.feature) | 1 | 0 |
| BG-B11 | 上月的預算 0 照常複製 | [複製上月預算.feature](../truth/features/backend/預算/複製上月預算.feature) | 1 | 0 |
| BG-B12 | 預算使用比例如實計算，進度條上限 100% 並列出超支金額 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B13 | 未設定預算的分類不顯示比例與超支 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B14 | 預計收入與實際收入分開回傳 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B15 | 分類預算合計大於總支出預算時回傳提醒 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B16 | 退款另列，退款大於消費時已使用為負且進度條從 0 起 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B17 | 退款大於當月消費時預算標示退款超過當月消費 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B18 | 未入帳的分期期數另列為預計支出且不計入已使用 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B19 | 未設定預算的月份回傳上月是否可複製 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B20 | 查詢月份格式不正確被拒絕 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B21 | 預算 0 時只要有支出就算超支，不計使用比例 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B22 | 預算 0 時退款大於當月消費不算超支 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-B23 | 子類別的支出併入所屬大類的預算 | [預算使用狀態.feature](../truth/features/backend/預算/預算使用狀態.feature) | 1 | 0 |
| BG-F01 | 未設定預算的月份提供空白開始與複製上月兩種選擇 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F02 | 上月沒有預算時複製上月無法點選並說明原因 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F03 | 修改由上月複製的新月份預算後，預算頁顯示新月份的設定 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F04 | 分類預算合計大於總支出預算時畫面提醒 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F05 | 分類預算合計大於總支出預算時仍儲存成功 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F06 | 預算使用比例如實顯示，進度條不超出且列出超支金額 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F07 | 未設定預算的分類不顯示為預算 0 元或超支 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F08 | 預計收入與實際收入分開顯示 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F09 | 退款另列且進度條從 0 起 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F10 | 退款超過當月消費時預算頁提示 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F11 | 未入帳的分期期數另列為預計支出 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F12 | 未入帳的分期期數不計入預算已使用 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F13 | 切換月份載入失敗時不顯示其他月份的預算，並可重新載入 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F14 | 重新整理後停留在目前查看的月份 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F15 | 預算 0 時有支出就顯示超支，不顯示使用百分比 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F16 | 預算 0 且沒有支出時顯示剩餘 0 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F17 | 預算 0 時退款超過當月消費，顯示剩餘退款超出的金額 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
| BG-F18 | 編輯預算時可以填 0 | [預算頁.feature](../truth/features/frontend/預算/預算頁.feature) | 1 | 0 |
