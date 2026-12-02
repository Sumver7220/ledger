"use client";

import { useReadOnly } from "@/components/partner-view";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@mantine/core";
import { LedgerEmpty } from "@/components/ledger-empty";
import type { Schemas } from "@/contracts";
import { ntd, plainAmount, shortDate, signedAmount, taipeiToday } from "@/lib/format";
import { PeriodPostForm } from "@/components/period-post-form";
import { MonthSwitcher } from "@/components/month-switcher";
import { budgetLine } from "@/domain/budget-metrics";
import { categoryPath } from "@/lib/categories";
import { detailHref } from "@/lib/detail-return";
import { OverviewSpending } from "@/components/overview-spending";
import { CategoryTile } from "@/components/category-tile";
import { InfoTip } from "@/components/info-tip";

type Overview = Schemas["Overview"];
type Period = Overview["actionItems"]["fixedPeriods"][number];

const taipeiMonth = () => taipeiToday().slice(0, 7);
const monthLabel = (value: string) => `${value.slice(0, 4)} 年 ${Number(value.slice(5))} 月`;
const daysInMonth = (value: string) => new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)), 0)).getUTCDate();
const daysBetween =(from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const VISIBLE_PERIODS = 3;
// 待處理第二行只寫最需要知道的一件事：逾期幾天、今天到期，或到期日。
function DueText({ due, today }: { due: string; today: string }) {
  const days = daysBetween(today, due);
  if (days < 0) return <span className="action-row-due overdue">逾期 {-days} 天</span>;
  return <span className="action-row-due">{days === 0 ? "今天到期" : shortDate(due)}</span>;
}

// 預算環：已花（實心）接著固定與分期待入帳（淡色），「今天」是軌道上的小點，和花費進度對照。
const RING_RADIUS = 86;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function BudgetRing({ spentPercent, pendingPercent, todayPercent }: { spentPercent: number; pendingPercent: number; todayPercent: number | null }) {
  const spent = Math.min(100, Math.max(0, spentPercent));
  const pending = Math.min(100 - spent, Math.max(0, pendingPercent));
  const arc = (percent: number) => (percent / 100) * RING_LENGTH;
  const todayAngle = todayPercent === null ? null : (todayPercent / 100) * 2 * Math.PI;
  return <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
    <circle className="budget-ring-track" cx="100" cy="100" r={RING_RADIUS} />
    {pending > 0 && <circle className="budget-ring-pending" cx="100" cy="100" r={RING_RADIUS} strokeDasharray={`${arc(pending)} ${RING_LENGTH}`} strokeDashoffset={-arc(spent)} />}
    {spent > 0 && <circle className="budget-ring-spent" cx="100" cy="100" r={RING_RADIUS} strokeDasharray={`${arc(spent)} ${RING_LENGTH}`} />}
    {todayAngle !== null && <circle className="budget-ring-today" r="4" cx={100 + RING_RADIUS * Math.cos(todayAngle)} cy={100 + RING_RADIUS * Math.sin(todayAngle)} />}
  </svg>;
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
    <CategoryTile names={[period.planName, period.planKind === "installment" ? "分期" : "固定"]} />
    <div className="action-row-main">
      <strong>{period.planName}{period.planKind === "installment" && <span className="action-row-sequence"> 第 {period.sequence} 期</span>}</strong>
      <DueText due={period.dueDate} today={today} />
    </div>
    <strong className="action-row-amount">{plainAmount(period.plannedAmount)}</strong>
    {!readOnly && <Button className="action-row-post" size="compact-sm" radius="xl" variant={expanded ? "default" : "light"} aria-expanded={expanded} onClick={onToggle}>記下</Button>}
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
        if (response.status === 401) { router.replace("/sign-in?expired=1"); return; }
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
  const hasActionItems = periods.length > 0 || reviewCount > 0;
  // 總覽只列最早到期的幾期，其餘到固定支出頁處理；期數沒有上限，全列會把下面的區塊推得很遠。
  const visiblePeriods = periods.slice(0, VISIBLE_PERIODS);
  const hiddenPeriods = periods.length - visiblePeriods.length;
  // 已花不加負號；退款超過消費時寫出來，不讓它看起來像一般的數字。
  const expenseText = !current ? placeholder : spent < 0 ? `退款超出 ${plainAmount(spent)}` : plainAmount(spent);
  const commitment = current?.commitment;
  const elapsedDays = isCurrentMonth && today ? Number(today.slice(8, 10)) : null;
  // 每天可花：預算剩餘先扣掉本月還沒入帳的固定與分期，再平均到含今天的剩餘天數；只在本月且有預算時顯示。
  const dailyAllowance = current && remaining !== null && elapsedDays
    ? Math.max(0, Math.floor((remaining - current.actionItems.monthPendingTotal) / (daysInMonth(month) - elapsedDays + 1)))
    : null;

  return <main id="main-content" tabIndex={-1} className="page-wrap overview-page">
    <div className="page-heading">
      <h1>{isCurrentMonth ? "本月總覽" : `${monthLabel(month)}總覽`}</h1>
      <MonthSwitcher value={month} currentMonth={taipeiMonth()} label="選擇月份" onChange={(next) => { if (next) goToMonth(next); }} />
    </div>

    {loadError && <div className="notice-banner" role="alert">
      <p>{loadError}{current ? "畫面上是上次載入的資料。" : ""}</p>
      <Button variant="default" onClick={() => { setLoadError(""); setRetryCount((count) => count + 1); }}>重試</Button>
    </div>}

    {current?.totals.refundExceedsExpense && <p className="callout warning">退款超過當月消費：消費 {ntd(current.totals.grossExpense)}、退款 {ntd(current.totals.refunds)}，淨額 <strong className="expense">−{ntd(current.totals.expense)}</strong></p>}

    <div className="card-row overview-grid">
    <section className="panel budget-overview-panel" aria-label="支出與預算" aria-busy={!current && !failed}>
      <div className="budget-hero">
        <div className="budget-figure budget-figure-remaining">
          <div className="budget-ring-box">
            {current && totalBudget !== null
              ? <div className="budget-ring" role="progressbar" aria-label={`${monthWord}預算使用比例`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(budgetProgress)} aria-valuetext={spent > totalBudget ? `已超支 ${ntd(spent - totalBudget)}` : spent < 0 ? "退款超過消費，預算使用為 0%" : totalBudget === 0 ? "本月預算為 0，沒有支出" : `${usageRatio ?? Math.round(budgetProgress)}% 已使用${elapsedDays ? `，本月已過 ${elapsedDays} 天` : ""}`}>
                <span className={spent > totalBudget ? "over" : ""}>
                  <BudgetRing spentPercent={budgetProgress} pendingPercent={totalBudget > 0 ? (current.actionItems.monthPendingTotal / totalBudget) * 100 : 0} todayPercent={elapsedDays ? (elapsedDays / daysInMonth(month)) * 100 : null} />
                </span>
              </div>
              : <div className="budget-ring" aria-hidden="true"><span><BudgetRing spentPercent={0} pendingPercent={0} todayPercent={null} /></span></div>}
            <div className="budget-ring-center">
              {current && totalBudget !== null ? <>
                <h2>{remaining !== null && remaining < 0 ? "超支" : "還能花"}</h2>
                <span className={`budget-remaining-value${remaining !== null && remaining < 0 ? " expense" : ""}`}>{remaining === null ? "—" : plainAmount(remaining)}</span>
                <p className="budget-total">預算 {plainAmount(totalBudget)}</p>
              </> : current ? <>
                <h2>還能花</h2>
                <p className="budget-unset">尚未設定{isCurrentMonth ? "" : " "}{monthWord}支出預算</p>
                <Link className="text-link" href={`/budgets/${month}`}>設定預算</Link>
              </> : <>
                <h2>還能花</h2>
                <span className="budget-remaining-value">{placeholder}</span>
              </>}
            </div>
          </div>
        </div>

        <div className="budget-stats">
          <div className="budget-figure budget-spent">
            <h2><i className="budget-dot" aria-hidden="true" /><Link href={`/records?month=${month}&recordType=expense`}>已花</Link></h2>
            <span className="budget-expense-value">{expenseText}</span>
            <InfoTip label="已花怎麼算">已記錄的消費，扣除退款。固定與分期記下後才算進來。</InfoTip>
          </div>
          {/* 每月固定要付：記下了沒有都算；色點對應預算環上「還要付」的淡色段。 */}
          {commitment && commitment.total > 0 && <Link className="budget-daily budget-commitment" href="/scheduled">
            <span>固定要付</span><strong>{plainAmount(commitment.total)}</strong>
            <small><i aria-hidden="true" />還要付 <b>{plainAmount(commitment.remaining)}</b></small>
          </Link>}
          {dailyAllowance !== null && <div className="budget-daily"><span>每天可花</span><strong>{plainAmount(dailyAllowance)}</strong></div>}
          <section className="overview-financial-strip" aria-label="收入與結餘" aria-busy={!current && !failed}>
            <Link className="overview-financial-item" href={`/records?month=${month}&recordType=income`}>
              <span>收入</span><strong className="income">{current ? `${income > 0 ? "+" : ""}${plainAmount(income)}` : placeholder}</strong>
            </Link>
            <div className="overview-financial-item">
              <span>結餘</span>
              <InfoTip label="結餘怎麼算">收入減支出，不是銀行餘額或可動用資金。</InfoTip>
              <strong className={net < 0 ? "expense" : ""}>{current ? signedAmount(net) : placeholder}</strong>
            </div>
          </section>
          {current && totalBudget !== null && <Link className="text-link budget-manage" href={`/budgets/${month}`}>管理預算</Link>}
        </div>
      </div>
    </section>

    <OverviewSpending key={month} month={month} monthWord={monthWord} />

    <section className="panel action-panel" aria-label="待處理"><div className="section-title"><h2>待處理</h2>{hasActionItems && <span className="muted">{periods.length + (reviewCount > 0 ? 1 : 0)} 項</span>}</div>
      {notice && <p className="form-success action-notice" role="status">{notice}</p>}
      {!current ? <p className="loading-state" role="status">{failed ? "總覽資料載入失敗" : "正在載入總覽…"}</p> : !hasActionItems ? <p className="action-empty">目前沒有待處理的事項</p> : <div className="action-list">
        {visiblePeriods.map((period) => {
          const key = `${period.planId}:${period.sequence}`;
          return <PeriodRow key={key} period={period} today={today} expanded={openPeriod === key}
            onToggle={() => { setNotice(""); setOpenPeriod(openPeriod === key ? null : key); }}
            onPosted={(message) => { setOpenPeriod(null); setNotice(message); window.dispatchEvent(new Event("ledger:updated")); }} />;
        })}
        {!readOnly && reviewCount > 0 && <Link className="action-row" href="/reconcile">
          <CategoryTile names={["帳單"]} />
          <div className="action-row-main"><strong>帳單待確認</strong><span>{reviewCount} 列還沒處理</span></div>
          <span className="action-row-go">前往對帳</span>
        </Link>}
        {hiddenPeriods > 0 && <Link className="text-link action-more" href="/scheduled">還有 {hiddenPeriods} 期，前往固定支出</Link>}
      </div>}
    </section>
    </div>

    <div className="card-row records-layout overview-detail-grid">
      <section className="panel recent-panel"><div className="section-title"><h2>最近的紀錄</h2><Link className="text-link" href={`/records?month=${month}`}>查看全部</Link></div>
        {!current ? <p className="loading-state" role="status">{failed ? "紀錄載入失敗" : "正在載入紀錄…"}</p>
          : !current.recentTransactions.length ? <LedgerEmpty order={3} title={`${monthWord}還沒有紀錄`} description="記下第一筆後，這裡會列出最近的變化。" actions={!readOnly && <Button variant="light" color="ledger" onClick={() => window.dispatchEvent(new Event("ledger:open-entry"))}>記一筆</Button>} />
          : <div className="record-list">{current.recentTransactions.map((item) => <Link className="record-row" href={detailHref(item.transactionId, `/overview?month=${month}`)} key={item.transactionId}>
            <CategoryTile names={[item.category?.name, item.category?.parentName, item.title]} kind={item.kind === "income" ? "income" : "expense"} />
            <div className="record-main"><strong>{item.title}</strong><span>{item.category ? categoryPath(item.category) : "收入"}・{shortDate(item.transactionDate)}</span></div>
            <strong className={`record-amount ${item.kind === "income" ? "income" : "expense"}`}>{item.kind === "income" ? "+" : ""}{plainAmount(item.amount)}</strong>
          </Link>)}</div>}
      </section>
    </div>
  </main>;
}
