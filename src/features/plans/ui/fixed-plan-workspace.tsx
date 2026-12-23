"use client";

import { useReadOnly } from "@/features/partners/ui/partner-view";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@mantine/core";
import { LedgerEmpty } from "@/shared/ui/ledger-empty";
import type { Schemas } from "@/contracts";
import { api } from "@/shared/ui/api";
import { MonthSwitcher } from "@/shared/ui/month-switcher";
import { money, shortDate, taipeiToday } from "@/shared/ui/format";
import { formatLedgerMonth } from "@/shared/ui/ledger-month";
import { detailHref } from "@/shared/ui/detail-return";
import { InfoTip } from "@/shared/ui/info-tip";
import type { Board, Category, PaymentSource, PostedPeriod } from "./plan-types";
import { CommitmentForecast, CommitmentSummary } from "./commitment-panels";
import { CreatePlanForm } from "./create-plan-form";
import { PeriodRow } from "./period-row";
import { PlanRow } from "./plan-row";

export function FixedPlanWorkspace() {
  const readOnly = useReadOnly();
  const [month, setMonth] = useState(() => taipeiToday().slice(0, 7));
  const [board, setBoard] = useState<Board | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [sources, setSources] = useState<PaymentSource[]>([]);
  const [methodOrder, setMethodOrder] = useState<string[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const [posted, setPosted] = useState<PostedPeriod[]>([]);
  const [creating, setCreating] = useState<"fixed" | "installment" | null>(null);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const loadId = ++latestLoad.current;
    const [plans, settings] = await Promise.all([
      api<Board>(`/api/v1/plans?month=${month}`),
      api<Schemas["Settings"]>("/api/v1/settings"),
    ]);
    // 登入過期由版面導回登入頁，不必再顯示載入失敗。
    if (loadId !== latestLoad.current || plans.status === 401) return;
    if (!plans.ok || !plans.data) { setLoadFailed(true); return; }
    setLoadFailed(false);
    setBoard(plans.data);
    if (settings.ok && settings.data) {
      setCategories(settings.data.categories.filter((item) => item.kind === "expense" && !item.archived));
      setSources(settings.data.paymentSources.filter((item) => !item.archived));
      setMethodOrder(settings.data.paymentMethodOrder);
    }
  }, [month]);

  useEffect(() => {
    void Promise.resolve().then(load);
    window.addEventListener("ledger:updated", load);
    return () => window.removeEventListener("ledger:updated", load);
  }, [load]);

  // 切換月份時，新資料回來前不把舊月份的待處理留在新月份底下。
  const current = board?.month === month ? board : null;
  const pending = current?.pendingThisMonth ?? [];
  // 伺服器回傳本月已處理的期；剛入帳、還沒重新載入的也一起列出（以 periodId 去重）。
  const handledHere = [...(current?.handledThisMonth ?? []), ...posted.filter((item) => item.periodMonth === month)]
    .filter((item, index, list) => list.findIndex((other) => other.periodId === item.periodId) === index);
  const monthWord = formatLedgerMonth(month);

  const refreshAfter = useCallback(async (message: string) => {
    if (message) setNotice(message);
    await load();
  }, [load]);

  return <main id="main-content" tabIndex={-1} className="page-wrap scheduled-page">
    <div className="page-heading">
      <div><h1>固定與分期</h1><InfoTip label="固定與分期怎麼算">先排好日期和預計金額；要等入帳後才會算進支出。</InfoTip></div>
      <div className="scheduled-heading-actions">
        {!creating && <><MonthSwitcher value={month} currentMonth={taipeiToday().slice(0, 7)} label="查看月份" onChange={(next) => { if (next) { setNotice(""); setPosted([]); setMonth(next); } }} />{!readOnly && <><Button type="button" variant="light" color="ledger" onClick={() => setCreating("fixed")}>新增固定支出</Button><Button type="button" variant="default" onClick={() => setCreating("installment")}>新增分期</Button></>}</>}
      </div>
    </div>

    {loadFailed && <div className="notice-banner" role="alert"><p>目前無法載入固定與分期。</p><Button type="button" variant="default" onClick={() => { setLoadFailed(false); void load(); }}>重新載入</Button></div>}
    {notice && <p className="form-success plan-notice" role="status">{notice}</p>}

    {creating && <CreatePlanForm key={creating} kind={creating} categories={categories} sources={sources} methodOrder={methodOrder} onCancel={() => setCreating(null)} onCreated={async (message) => { setCreating(null); await refreshAfter(message); }} />}

    {!creating && !current && !loadFailed && <p role="status" className="plan-loading">載入固定與分期中…</p>}

    {!creating && current && current.plans.length === 0 && <section className="panel page-fill"><LedgerEmpty order={2} title="還沒有固定支出或分期" description="例如房租、訂閱或分期付款。建立後，到期時會出現在這裡等你確認。" /></section>}

    {!creating && current && current.plans.length > 0 && <>
      <div className="card-row plan-commitment-row">
        <CommitmentSummary commitment={current.commitment} monthWord={monthWord} />
        <CommitmentForecast forecast={current.forecast} month={month} />
      </div>

      <section className="panel plan-panel page-fill" aria-label="待處理">
        <div className="plan-panel-heading"><h2>{monthWord}待處理</h2></div>
        {pending.length === 0 && handledHere.length === 0
          ? <p className="plan-empty">這個月沒有待處理的固定支出或分期。</p>
          : <div className="plan-list">
            {pending.map((period) => <PeriodRow key={period.periodId} period={period} onChanged={async (message, result) => { if (result) setPosted((items) => [...items, result]); await refreshAfter(message); }} />)}
            {handledHere.map((period) => <article className="plan-period-row" data-period-month={period.periodMonth} key={period.periodId}>
              <div className="plan-row-main"><strong>{period.planName}</strong><small>{shortDate(period.dueDate)}・{period.status === "skipped" ? "已略過" : period.postingMethod === "carried_over" ? "已標記處理" : "已入帳"}</small></div>
              <strong className="plan-row-amount">{money(period.transactionAmount ?? period.plannedAmount)}</strong>
              {period.transactionId && <Link className="text-link plan-period-link" href={detailHref(period.transactionId, "/scheduled")}>查看支出</Link>}
            </article>)}
          </div>}
      </section>

      <section className="panel plan-panel" aria-label="所有計畫">
        <div className="plan-panel-heading"><h2>所有計畫</h2><span className="plan-count">{current.plans.length} 個</span></div>
        <div className="plan-list">{current.plans.map((plan) => <PlanRow key={plan.planId} plan={plan} month={month} nextPeriod={[...pending, ...current.upcoming].find((period) => period.planId === plan.planId)} onChanged={refreshAfter} />)}</div>
      </section>
    </>}
  </main>;
}
