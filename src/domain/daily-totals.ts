import { ledgerTotals } from "./ledger-totals";

// 月曆檢視的每日收支：與 ledgerTotals 同口徑，只把範圍縮成一天（002 FR-005、FR-019）。

export type DailyEntry = {
  /** 記帳日期 YYYY-MM-DD */
  date: string;
  kind: "income" | "expense";
  /** 個人金額：收入、一般支出、代墊的自己分攤、他人代付 */
  amount: number;
};

export type DailyRefund = {
  /** 退款日期 YYYY-MM-DD */
  date: string;
  /** 分給自己的部分 */
  selfAmount: number;
};

export type DailyTotals = { date: string; expense: number; income: number };

export function dailyTotals(entries: DailyEntry[], refunds: DailyRefund[]): DailyTotals[] {
  const byDate = new Map<string, { grossExpense: number; refunds: number; income: number }>();
  const bucket = (date: string) => {
    let value = byDate.get(date);
    if (!value) byDate.set(date, value = { grossExpense: 0, refunds: 0, income: 0 });
    return value;
  };
  for (const entry of entries) {
    if (entry.kind === "income") bucket(entry.date).income += entry.amount;
    else bucket(entry.date).grossExpense += entry.amount;
  }
  for (const refund of refunds) bucket(refund.date).refunds += refund.selfAmount;

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => {
      const totals = ledgerTotals(value);
      return { date, expense: totals.expense, income: totals.income };
    })
    .filter((day) => day.expense !== 0 || day.income !== 0);
}
