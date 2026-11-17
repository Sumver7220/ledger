import { query } from "../../shared/db";

// 固定支出以月份指稱期別（固定與分期 dsl.md：月份換算為該計畫的 `sequence`）。
// 以計畫開始月份為第 1 期，依月份差推得 sequence；不依賴該期是否已具體化。
export async function fixedPlanSequenceForMonth(ledgerId: string, planId: string, month: string): Promise<number> {
  const [plan] = await query<{ start_month: string }>(
    `SELECT start_month FROM plans WHERE plan_id = $1 AND ledger_id = $2`,
    [planId, ledgerId],
  );
  if (!plan) throw new Error(`找不到計畫 ${planId}`);
  const [startYear, startMonth] = plan.start_month.split("-").map(Number);
  const [year, monthNumber] = month.split("-").map(Number);
  const sequence = (year - startYear) * 12 + (monthNumber - startMonth) + 1;
  if (sequence < 1) throw new Error(`${month} 早於計畫開始月份 ${plan.start_month.slice(0, 7)}`);
  return sequence;
}
