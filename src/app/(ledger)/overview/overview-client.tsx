"use client";

import { useReadOnly } from "@/components/partner-view";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { ntd, shortDate, taipeiToday } from "@/lib/format";
import { PeriodPostForm } from "@/components/period-post-form";
import { MonthSwitcher } from "@/components/month-switcher";
import { budgetLine } from "@/domain/budget-metrics";
import { counterpartyLabel } from "@/lib/debt-labels";
import { categoryPath } from "@/lib/categories";
import { detailHref } from "@/lib/detail-return";
import { OverviewSpending } from "@/components/overview-spending";

type Overview = Schemas["Overview"];
type Period = Overview["actionItems"]["fixedPeriods"][number];

const taipeiMonth = () => taipeiToday().slice(0, 7);
const monthLabel = (value: string) => `${value.slice(0, 4)} 年 ${Number(value.slice(5))} 月`;
const daysInMonth = (value: string) => new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)), 0)).getUTCDate();
const daysBetween =(from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function DueText({ due, today }: { due: string; today: string }) {
  const days = daysBetween(today, due);
  if (days < 0) return <span className="overdue">{shortDate(due)}・已逾期 {-days} 天</span>;
  return <span>{shortDate(due)}・{days === 0 ? "今天到期" : `還有 ${days} 天`}</span>;
}

function PeriodRow({ period, today, expanded, onToggle, onPosted }: {
  period: Period;
  today: string;
  expanded: boolean;
  onToggle: () => void;
  onPosted: (message: string) => void;
}) {
  const readOnly = useReadOnly();
  return <article className="action-row">
    <div className="action-row-main">
      <strong>{period.planName}</strong>
      <span className="action-row-kind">{period.planKind === "installment" ? `分期第 ${period.sequence} 期` : "固定支出"}</span>
      <DueText due={period.dueDate} today={today} />
    </div>
    <strong className="action-row-amount">{ntd(period.plannedAmount)}</strong>
    {!readOnly && <Button variant={expanded ? "default" : "light"} aria-expanded={expanded} onClick={onToggle}>記下本次</Button>}
    {!readOnly && expanded && <PeriodPostForm period={period} onCancel={onToggle} onPosted={onPosted} />}
  </article>;
}

export default function OverviewClient({ initialMonth }: { initialMonth?: string }) {
  const [month, setMonth] = useState(initialMonth ?? taipeiMonth);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [notice, setNotice] = useState("");
  const [openPeriod, setOpenPeriod] = useState<string | null>(null);
  const router = useRouter();
  const readOnly = useReadOnly();
  // 導覽回 /overview 時元件不會重新掛載，月份要跟著網址更新。
  const [syncedInitialMonth, setSyncedInitialMonth] = useState(initialMonth);
  if (initialMonth !== syncedInitialMonth) {
    setSyncedInitialMonth(initialMonth);
    // 按月份箭頭時 state 已先更新，網址跟上來時不能再重置，否則會清掉載入失敗的訊息。
    const urlMonth = initialMonth ?? taipeiMonth();
    if (urlMonth !== month) {
      setMonth(urlMonth);
      setLoadError("");
      setNotice("");
      setOpenPeriod(null);
    }
  }

  useEffect(() => {
    let active = true;
    const load = () => void fetch(`/api/v1/overview?month=${encodeURIComponent(month)}`, { cache: "no-store" }).then(async (response) => {
        if (response.status === 401) { router.replace("/sign-in"); return; }
        if (!response.ok) throw new Error(response.statusText);
        const result = await response.json();
        if (active) { setOverview(result); setLoadError(""); }
      }).catch(() => { if (active) setLoadError("目前無法載入總覽。"); });
    load();
    window.addEventListener("ledger:updated", load);
    return () => { active = false; window.removeEventListener("ledger:updated", load); };
  }, [month, retryCount, router]);

  // 切換月份時舊資料還留在 state，只有月份相符才能顯示，否則會把別月的數字掛在新月份底下。
  const current = overview?.month === month ? overview : null;
  const failed = !current && Boolean(loadError);
  const isCurrentMonth = current?.isCurrentMonth ?? month === taipeiMonth();
  const monthWord = isCurrentMonth ? "本月" : `${Number(month.slice(5))} 月`;
  const placeholder = failed ? "—" : "載入中…";
  const goToMonth = (nextMonth: string) => {
    setMonth(nextMonth);
    setLoadError("");
    setNotice("");
    setOpenPeriod(null);
    router.replace(nextMonth === taipeiMonth() ? "/overview" : `/overview?month=${nextMonth}`);
  };

  const today = current?.debtSummary.asOf ?? "";
  const net = current?.totals.net ?? 0;
  const spent = current?.totals.expense ?? 0;
  const income = current?.totals.income ?? 0;
  const totalBudget = current?.budget.totalBudget ?? null;
  const remaining = current?.budget.remaining ?? null;
  // 預算 0 代表本月不該花：有淨支出就滿格（003 FR-004），不除以 0。
  const budgetProgress = totalBudget === null ? 0 : totalBudget === 0 ? (spent > 0 ? 100 : 0) : Math.min(100, Math.max(0, (spent / totalBudget) * 100));
  // 與預算頁用同一個算法與精度（一位小數），避免同一個月出現 58.6% 與 59% 兩種數字（R12）。
  const usageRatio = totalBudget ? budgetLine(totalBudget, spent, 0).usageRatio : null;
  const periods = [...(current?.actionItems.fixedPeriods ?? []), ...(current?.actionItems.installmentPeriods ?? [])]
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  // 帳單對帳屬於自己，查看對方帳本時不列。
  const reviewCount = !readOnly && current ? Object.values(current.actionItems.statementRowsToReview).reduce((sum, value) => sum + value, 0) : 0;
  const dueDebts = [...(current?.actionItems.dueDebts ?? [])].sort((a, b) => (a.dueOn ?? "").localeCompare(b.dueOn ?? ""));
  const hasActionItems = periods.length > 0 || reviewCount > 0 || dueDebts.length > 0;
  const expenseText = !current ? placeholder : spent < 0 ? `退款超出 ${ntd(spent)}` : `${spent > 0 ? "−" : ""}${ntd(spent)}`;
  const elapsedDays = isCurrentMonth && today ? Number(today.slice(8, 10)) : null;

  return <main id="main-content" tabIndex={-1} className="page-wrap overview-page">
    <div className="page-heading">
      <h1>{isCurrentMonth ? "本月總覽" : `${monthLabel(month)}總覽`}</h1>
      <MonthSwitcher value={month} currentMonth={taipeiMonth()} label="選擇月份" onChange={(next) => { if (next) goToMonth(next); }} />
    </div>

    {loadError && <div className="notice-banner" role="alert">
      <p>{loadError}{current ? "畫面上是上次載入的資料。" : ""}</p>
      <Button variant="default" onClick={() => { setLoadError(""); setRetryCount((count) => count + 1); }}>重試</Button>
    </div>}

    <section className="panel budget-overview-panel" aria-label="支出與預算" aria-busy={!current && !failed}>
      <div className="budget-figures">
        <div className="budget-figure">
          <h2><Link href={`/records?month=${month}&recordType=expense`}>{monthWord}支出</Link></h2>
          <span className="budget-expense-value">{expenseText}</span>
          <p>已記錄消費，扣除退款</p>
        </div>
        <div className="budget-figure budget-figure-remaining">
          {current && totalBudget !== null ? <>
            <h2>{remaining !== null && remaining < 0 ? "超支" : "預算剩餘"}</h2>
            <span className={`budget-remaining-value${remaining !== null && remaining < 0 ? " expense" : ""}`}>{remaining === null ? "—" : ntd(remaining)}</span>
            <p>{totalBudget === 0 ? `${monthWord}預算為 NT$ 0` : `預算 ${ntd(totalBudget)}`}</p>
            {current.actionItems.monthPendingTotal > 0 && <p className="budget-pending">另有 {ntd(current.actionItems.monthPendingTotal)} 固定與分期{monthWord}待入帳</p>}
          </> : current ? <>
            <h2>預算剩餘</h2>
            <p className="budget-unset">尚未設定{isCurrentMonth ? "" : " "}{monthWord}支出預算</p>
            <Link className="text-link" href={`/budgets/${month}`}>設定預算 →</Link>
          </> : <>
            <h2>預算剩餘</h2>
            <span className="budget-remaining-value">{placeholder}</span>
          </>}
        </div>
      </div>
      {current && totalBudget !== null && <>
        <div className="budget-overview-meter">
        <div className="budget-overview-progress" role="progressbar" aria-label={`${monthWord}預算使用比例`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(budgetProgress)} aria-valuetext={spent > totalBudget ? `已超支 ${ntd(spent - totalBudget)}` : spent < 0 ? "退款超過消費，預算使用為 0%" : totalBudget === 0 ? "本月預算為 0，沒有支出" : `${Math.round(budgetProgress)}% 已使用`}>
          <span className={spent > totalBudget ? "over" : ""} style={{ width: `${budgetProgress}%` }} />
        </div>
        {/* 「今天」刻度：本月已過天數占當月天數的位置，和花費進度直接對照；文字說明已在下方，刻度不朗讀。 */}
        {elapsedDays && <i className="budget-overview-today" aria-hidden="true" style={{ left: `${(elapsedDays / daysInMonth(month)) * 100}%` }} />}
        </div>
        <div className="budget-overview-foot">
          <span>{spent < 0 ? "退款超過當月消費，預算使用以 0% 顯示" : spent > totalBudget ? `超出預算 ${ntd(spent - totalBudget)}` : totalBudget === 0 ? `${monthWord}預算為 0，目前沒有支出` : `${usageRatio ?? Math.round(budgetProgress)}% 已使用${elapsedDays ? `・本月已過 ${elapsedDays} 天` : ""}`}</span>
          <Link className="text-link" href={`/budgets/${month}`}>管理預算 →</Link>
        </div>
      </>}
    </section>

    <OverviewSpending key={month} month={month} monthWord={monthWord} />

    <section className="overview-financial-strip" aria-label="收入與淨收支" aria-busy={!current && !failed}>
      <Link className="overview-financial-item" href={`/records?month=${month}&recordType=income`}>
        <span>{monthWord}收入</span><strong className="income">{current ? `${income > 0 ? "+" : ""}${ntd(income)}` : placeholder}</strong>
      </Link>
      <div className="overview-financial-item">
        <span>{monthWord}淨收支</span>
        <strong className={net < 0 ? "expense" : ""}>{current ? `${net < 0 ? "−" : ""}${ntd(net)}` : placeholder}</strong>
        <small>收入減支出，不是銀行餘額或可動用資金</small>
      </div>
    </section>

    {current?.totals.refundExceedsExpense && <p className="callout warning">退款超過當月消費：消費 {ntd(current.totals.grossExpense)}、退款 {ntd(current.totals.refunds)}，淨額 <strong className="expense">−{ntd(current.totals.expense)}</strong></p>}

    <section className="panel action-panel" aria-label="需要處理"><div className="section-title"><h2>需要處理</h2><span className="muted">近 7 天內與已逾期</span></div>
      {notice && <p className="form-success action-notice" role="status">{notice}</p>}
      {!current ? <p className="loading-state" role="status">{failed ? "總覽資料載入失敗" : "正在載入總覽…"}</p> : !hasActionItems ? <p className="action-empty">目前沒有需要處理的事項</p> : <div className="action-list">
        {periods.map((period) => {
          const key = `${period.planId}:${period.sequence}`;
          return <PeriodRow key={key} period={period} today={today} expanded={openPeriod === key}
            onToggle={() => { setNotice(""); setOpenPeriod(openPeriod === key ? null : key); }}
            onPosted={(message) => { setOpenPeriod(null); setNotice(message); window.dispatchEvent(new Event("ledger:updated")); }} />;
        })}
        {!readOnly && reviewCount > 0 && <Link className="action-row" href="/reconcile">
          <div className="action-row-main"><strong>帳單待確認</strong><span>{reviewCount} 列還沒處理</span></div>
          <span className="action-row-go">前往對帳 →</span>
        </Link>}
        {dueDebts.map((debt) => <Link className="action-row" href={`/balances/${debt.debtId}`} key={debt.debtId}>
          <div className="action-row-main">
            <strong>{counterpartyLabel(debt.counterparty)}</strong>
            <span className="action-row-kind">{debt.direction === "lent" ? "待收回" : "待歸還"}</span>
            {debt.dueOn && <DueText due={debt.dueOn} today={today} />}
          </div>
          <strong className="action-row-amount">{ntd(debt.remainingAmount)}</strong>
          <span className="action-row-go">查看 →</span>
        </Link>)}
      </div>}
    </section>

    <div className="records-layout overview-detail-grid">
      {/* 往來款不開放給互相查看的對象。 */}
      {!readOnly && <section className="panel" aria-label="往來摘要"><div className="section-title"><h2>往來款</h2><span className="muted">截至 {today ? shortDate(today) : "目前"}</span></div>
        <div className="record-list">
          <Link className="record-row" href="/balances?side=receivable"><span>待收回</span><strong>{current ? ntd(current.debtSummary.receivableTotal) : placeholder}</strong></Link>
          <Link className="record-row" href="/balances?side=payable"><span>待歸還</span><strong>{current ? ntd(current.debtSummary.payableTotal) : placeholder}</strong></Link>
        </div>
        <p className="footnote">截至目前的未結清本金，不隨月份切換，也不算入任何月份的收支。</p>
      </section>}
      <section className="panel recent-panel"><div className="section-title"><h2>最近的紀錄</h2><Link className="text-link" href={`/records?month=${month}`}>查看全部 →</Link></div>
        {!current ? <p className="loading-state" role="status">{failed ? "紀錄載入失敗" : "正在載入紀錄…"}</p>
          : !current.recentTransactions.length ? <div className="empty-state"><h3>{monthWord}還沒有紀錄</h3><p>記下第一筆後，這裡會列出最近的變化。</p>{!readOnly && <Button variant="light" color="ledger" onClick={() => window.dispatchEvent(new Event("ledger:open-entry"))}>記一筆</Button>}</div>
          : <div className="record-list">{current.recentTransactions.map((item) => <Link className="record-row" href={detailHref(item.transactionId, `/overview?month=${month}`)} key={item.transactionId}>
            <div className="record-main"><strong>{item.title}</strong><span>{shortDate(item.transactionDate)}・{item.category ? categoryPath(item.category) : "收入"}</span></div>
            <strong className={`record-amount ${item.kind === "income" ? "income" : "expense"}`}>{item.kind === "income" ? "+" : "−"}{ntd(item.amount)}</strong>
          </Link>)}</div>}
      </section>
    </div>
  </main>;
}
