"use client";

import type { Schemas } from "@/contracts";
import { money } from "@/shared/ui/format";
import { formatLedgerMonth } from "@/shared/ui/ledger-month";
import { InfoTip } from "@/shared/ui/info-tip";

type Commitment = Schemas["MonthlyCommitment"];
type ForecastMonth = Schemas["CommitmentForecastMonth"];

/** 每月固定要付：這個月被固定與分期綁住的錢，記下後只從還要付移到已付，合計不變。 */
export function CommitmentSummary({ commitment, monthWord }: { commitment: Commitment; monthWord: string }) {
  const paidPercent = commitment.total > 0 ? Math.round((commitment.paid / commitment.total) * 100) : 0;
  return <section className="panel plan-commitment" aria-label="每月固定要付">
    <div className="plan-commitment-label"><span className="budget-figure-label">每月固定要付</span><InfoTip label="每月固定要付怎麼算">這個月所有固定支出與分期的金額，記下了沒有都算。略過的期、暫停中的計畫不算。記下後才算進已花。</InfoTip></div>
    <strong className="plan-figure-value">{money(commitment.total)}</strong>
    <p className="plan-commitment-split">固定 {money(commitment.fixed)}・分期 {money(commitment.installment)}</p>
    <div className="plan-commitment-bar" role="progressbar" aria-label={`${monthWord}已付比例`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={paidPercent} aria-valuetext={`已付 ${money(commitment.paid)}，還要付 ${money(commitment.remaining)}`}><i style={{ width: `${paidPercent}%` }} /></div>
    <div className="plan-commitment-legend">
      <span><i className="plan-dot-paid" aria-hidden="true" />已付 <strong>{money(commitment.paid)}</strong></span>
      <span><i className="plan-dot-remaining" aria-hidden="true" />還要付 <strong>{money(commitment.remaining)}</strong></span>
    </div>
    {commitment.pausedPlanCount > 0 && <p className="plan-commitment-note">另有 {commitment.pausedPlanCount} 個暫停中</p>}
  </section>;
}

/** 接下來 6 個月：長條依合計比例；分期付完後的第一個月畫出少掉的那段並標出名稱。 */
export function CommitmentForecast({ forecast, month }: { forecast: ForecastMonth[]; month: string }) {
  const max = Math.max(1, ...forecast.map((item) => item.total + item.finishedInstallments.reduce((sum, plan) => sum + plan.amount, 0)));
  return <section className="panel plan-forecast" aria-labelledby="plan-forecast-title">
    <div className="plan-panel-heading"><h2 id="plan-forecast-title">接下來 6 個月</h2></div>
    <ul className="plan-forecast-list" aria-label="接下來 6 個月">
      {forecast.map((item) => {
        const freed = item.finishedInstallments.reduce((sum, plan) => sum + plan.amount, 0);
        const tags = item.finishedInstallments.map((plan) => `${plan.planName}付完，少 ${money(plan.amount)}`);
        return <li key={item.month} className={item.month === month ? "is-current" : undefined} aria-label={[`${formatLedgerMonth(item.month)} ${money(item.total)}`, ...tags].join("，")}>
          <span className="plan-forecast-month" aria-hidden="true">{Number(item.month.slice(5))} 月</span>
          <span className="plan-forecast-track" aria-hidden="true">
            <i style={{ width: `${(item.total / max) * 100}%` }} />
            {freed > 0 && <b style={{ width: `${(freed / max) * 100}%` }} />}
          </span>
          <strong className="plan-forecast-amount" aria-hidden="true">{money(item.total)}</strong>
          {tags.map((tag) => <span key={tag} className="plan-forecast-tag" aria-hidden="true">{tag}</span>)}
        </li>;
      })}
    </ul>
  </section>;
}
