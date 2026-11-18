// 登入與註冊頁右側的示意：一頁手寫帳簿，最下方是總覽同款的預算進度條與「今天」刻度。
// 純裝飾，不是使用者的資料，整塊對輔助科技隱藏。
const ROWS: [string, string, string][] = [
  ["11/02", "全聯", "486"],
  ["11/03", "午餐便當", "110"],
  ["11/05", "電費", "1,630"],
  ["11/08", "鼎泰豐", "1,420"],
  ["11/12", "家樂福", "2,134"],
  ["11/16", "加油", "1,150"],
];

export function AuthLedgerSheet() {
  return <aside className="auth-ledger" aria-hidden="true">
    <div className="auth-ledger-sheet">
      <div className="auth-ledger-head"><span>11 月</span><small>支出</small></div>
      <ol className="auth-ledger-rows">
        {ROWS.map(([date, title, amount]) => <li key={date}><span>{date}</span><span>{title}</span><span>{amount}</span></li>)}
        <li className="auth-ledger-total"><span /><span>小計</span><span>6,930</span></li>
      </ol>
      <div className="auth-ledger-budget">
        <div><span>預算剩餘</span><strong>NT$ 18,070</strong></div>
        <div className="auth-ledger-meter"><span style={{ width: "28%" }} /><i style={{ left: "53%" }} /></div>
      </div>
    </div>
  </aside>;
}
