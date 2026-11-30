"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Menu, Modal, TextInput } from "@mantine/core";
import { ChevronLeft, Ellipsis, Plus } from "lucide-react";
import { CategoryTile } from "@/components/category-tile";
import { LedgerEmpty } from "@/components/ledger-empty";
import { ntd, plainAmount, taipeiToday } from "@/lib/format";
import { foreign, monthDay, partyName, splitLabel, tripCategoryLabel, tripMethodLabel, type Trip, type TripCategory, type TripExpense } from "@/lib/trip-format";
import { TripExchangeForm, TripExpenseForm } from "./trip-expense-form";
import { InvitationPanel, MappingFields, useExpenseCategories } from "./invitation-panel";

type Sheet = { kind: "expense"; expense: TripExpense | null } | { kind: "exchange"; exchange: Trip["exchanges"][number] | null } | { kind: "settle" } | { kind: "mapping" } | { kind: "invitation" } | { kind: "delete" } | null;

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const dayLabel = (date: string | null) => date === null ? "出發前" : `${monthDay(date)} 週${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}`;

function groupByDay(trip: Trip) {
  const groups: { key: string; label: string; total: number; items: TripExpense[] }[] = [];
  for (const expense of trip.expenses) {
    const date = expense.spentOn < trip.startDate ? null : expense.spentOn;
    const key = date ?? "before";
    let group = groups.find((item) => item.key === key);
    if (!group) { group = { key, label: dayLabel(date), total: 0, items: [] }; groups.push(group); }
    group.total += expense.twdAmount;
    group.items.push(expense);
  }
  // 清單由新到舊；出發前的放最後。
  return groups.sort((a, b) => (a.key === "before" ? 1 : b.key === "before" ? -1 : b.key.localeCompare(a.key)));
}

async function send(url: string, init: RequestInit) {
  const response = await fetch(url, init).catch(() => null);
  const body = await response?.json().catch(() => null);
  return { ok: Boolean(response?.ok), status: response?.status ?? 0, body };
}

export function TripWorkspace({ tripId, editExpenseId }: { tripId: string; editExpenseId?: string }) {
  const router = useRouter();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [loadError, setLoadError] = useState("");
  const [sheet, setSheet] = useState<Sheet>(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [settleOn, setSettleOn] = useState(taipeiToday());
  const [partnerReady, setPartnerReady] = useState<boolean | null>(null);
  const settings = useExpenseCategories();
  const [mapping, setMapping] = useState<Record<TripCategory, string> | null>(null);
  const [openedEdit, setOpenedEdit] = useState(false);

  const load = useCallback(async () => {
    const result = await send(`/api/v1/trips/${tripId}`, { cache: "no-store" });
    if (!result.ok) { setLoadError(result.status === 404 ? "找不到這趟旅行" : "目前無法載入旅行"); return; }
    setLoadError("");
    setTrip(result.body as Trip);
  }, [tripId]);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);
  useEffect(() => {
    void send("/api/v1/partner", { cache: "no-store" }).then((result) => setPartnerReady(result.ok ? Boolean(result.body?.partner) : false));
  }, []);

  // 從所有紀錄的「到旅行中修改」進來時，直接打開那一筆的修改表單。
  useEffect(() => {
    if (!trip || openedEdit || !editExpenseId) return;
    const expense = trip.expenses.find((item) => item.expenseId === editExpenseId);
    const timer = window.setTimeout(() => {
      setOpenedEdit(true);
      const member = trip.viewerRole === "owner" || trip.companion.membership === "joined";
      if (expense && member && !trip.settledOn) setSheet({ kind: "expense", expense });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [trip, editExpenseId, openedEdit]);

  const groups = useMemo(() => (trip ? groupByDay(trip) : []), [trip]);
  const sources = (settings?.paymentSources ?? []).filter((item) => !item.archived);
  const defaultSourceId = settings?.defaults.paymentSource?.paymentSourceId ?? sources.find((item) => item.sourceType === "credit_card")?.paymentSourceId ?? sources[0]?.paymentSourceId ?? "";

  if (!trip) return <main id="main-content" tabIndex={-1} className="page-wrap trip-page">
    <div className="page-heading"><div><Link className="debt-back-link" href="/trips"><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />旅行</Link><h1>旅行</h1></div></div>
    {loadError ? <div className="notice-banner" role="alert"><p>{loadError}</p><Button type="button" variant="default" onClick={() => void load()}>重新載入</Button></div> : <p role="status">載入旅行中…</p>}
  </main>;

  const isOwner = trip.viewerRole === "owner";
  const membership = trip.companion.membership;
  // 加入後兩人權限一樣；等待回覆時只能看。
  const isMember = isOwner || membership === "joined";
  const settled = Boolean(trip.settledOn);
  const editable = isMember && !settled;
  const { summary } = trip;
  const balance = summary.balance;
  const balanceText = balance.amount > 0 && balance.from && balance.to ? `${partyName(trip, balance.from)} 要給 ${partyName(trip, balance.to)}` : "兩邊互不相欠";
  const shareTotal = summary.shares.owner + summary.shares.companion;
  const maxCategory = Math.max(1, ...summary.byCategory.map((item) => item.twd));
  const maxDay = Math.max(1, ...summary.byDay.map((item) => item.twd));

  const applyTrip = (next: Trip, message = "") => { setTrip(next); setSheet(null); setNotice(message); setActionError(""); window.dispatchEvent(new Event("ledger:updated")); };

  async function act(url: string, init: RequestInit, message: string, after?: (body: unknown) => void) {
    setBusy(true); setActionError("");
    const result = await send(url, init);
    setBusy(false);
    if (!result.ok) { setActionError(result.body?.error?.message ?? "操作失敗，請稍後再試"); return; }
    if (after) after(result.body);
    else applyTrip(result.body as Trip, message);
  }

  const json = (method: string, body?: unknown, headers: Record<string, string> = {}): RequestInit => ({
    method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });

  // 畫面上用「你」稱呼看的人自己；確認面板與統計的權威文字仍用名字。
  const viewerName = (party: "owner" | "companion") => (party === trip.viewerRole ? "你" : partyName(trip, party));
  const owes = balance.amount > 0 && balance.from && balance.to;
  const ticketLine = owes ? `${viewerName(balance.from!)}要給${viewerName(balance.to!)}` : "兩邊互不相欠";
  const categoryRows = summary.byCategory.map((item, index) => ({ key: item.tripCategory, label: tripCategoryLabel(item.tripCategory), twd: item.twd, top: index === 0, max: maxCategory }));
  const dayRows = summary.byDay.map((item) => ({ key: item.date ?? "before", label: dayLabel(item.date), twd: item.twd, top: item.twd === maxDay, max: maxDay }));
  const lastExchange = trip.exchanges[trip.exchanges.length - 1];

  return <main id="main-content" tabIndex={-1} className="page-wrap trip-page">
    <div className="page-heading trip-heading">
      <div className="trip-heading-text">
        <Link className="debt-back-link" href="/trips"><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />旅行</Link>
        <h1>{trip.name}</h1>
        <p className="trip-heading-meta">
          {monthDay(trip.startDate)} – {monthDay(trip.endDate)} · {trip.currency} · {isOwner ? `和 ${trip.companion.name}` : `和 ${trip.owner.name}`}
          {!settled && isOwner && membership === "invited" ? ` · 等待 ${trip.companion.name} 加入` : ""}
        </p>
      </div>
      <div className="trip-actions">
        {editable && <Button type="button" variant="default" onClick={() => setSheet({ kind: "exchange", exchange: null })}>記換匯</Button>}
        {editable && <Button type="button" leftSection={<Plus size={16} strokeWidth={1.8} aria-hidden="true" />} onClick={() => setSheet({ kind: "expense", expense: null })}>記一筆</Button>}
        <Menu position="bottom-end">
          <Menu.Target><Button type="button" variant="default" aria-label="更多旅行操作"><Ellipsis size={18} strokeWidth={1.8} aria-hidden="true" /></Button></Menu.Target>
          <Menu.Dropdown>
            {isMember && <Menu.Item onClick={() => { setMapping(null); setSheet({ kind: "mapping" }); }}>我的分類對應</Menu.Item>}
            {isOwner && membership === "invited" && <Menu.Item onClick={() => void act(`/api/v1/trips/${trip.tripId}/invitation`, { method: "DELETE" }, "已收回邀請")}>收回邀請</Menu.Item>}
            {!isOwner && membership === "joined" && <Menu.Item color="brick" onClick={() => void act(`/api/v1/trips/${trip.tripId}/membership/leave`, { method: "POST" }, "", () => router.push("/trips"))}>退出旅行</Menu.Item>}
            {isOwner && <Menu.Item color="brick" onClick={() => setSheet({ kind: "delete" })}>刪除旅行</Menu.Item>}
          </Menu.Dropdown>
        </Menu>
      </div>
    </div>

    {notice && <p className="form-success" role="status">{notice}</p>}
    {actionError && !sheet && <p className="form-error" role="alert">{actionError}</p>}

    {isOwner && membership === "none" && partnerReady && <section className="panel trip-invite-banner" aria-label="邀請同行的人">
      <p><strong>邀請 {trip.companion.name} 一起記帳</strong><small>加入後，每一筆裡對方的那一份會記進對方的帳本</small></p>
      <Button type="button" variant="default" loading={busy} onClick={() => void act(`/api/v1/trips/${trip.tripId}/invitation`, { method: "POST" }, `已邀請 ${trip.companion.name}`)}>邀請</Button>
    </section>}
    {!isOwner && membership === "invited" && <section className="panel trip-invite-banner" aria-label="旅行邀請">
      <p><strong>{trip.owner.name} 邀請你加入這趟旅行</strong><small>加入後，你的那一份會記進你的帳本</small></p>
      <Button type="button" variant="default" onClick={() => setSheet({ kind: "invitation" })}>查看邀請</Button>
    </section>}

    <div className="trip-layout">
      <section className="panel trip-stats" aria-label="旅行統計">
        <div className="trip-stat">
          <span className="trip-stat-label">總共</span>
          <strong className="trip-stat-value" data-stat="總花費">{ntd(summary.totals.twd)}</strong>
          <span className="trip-stat-meta">{trip.expenses.length} 筆 · 外幣 {foreign(trip.currency, summary.totals.foreign)}</span>
        </div>
        <div className="trip-stat">
          <span className="trip-stat-label">各自負擔</span>
          <div className="trip-share-pair">
            <span data-stat={`${trip.owner.name}負擔`}><small>{viewerName("owner")}</small>{ntd(summary.shares.owner)}</span>
            <span data-stat={`${trip.companion.name}負擔`}><small>{viewerName("companion")}</small>{ntd(summary.shares.companion)}</span>
          </div>
          <div className="trip-share-bar" aria-hidden="true">
            <span style={{ flexGrow: shareTotal ? summary.shares.owner : 1 }} />
            <span style={{ flexGrow: shareTotal ? summary.shares.companion : 1 }} />
          </div>
        </div>
        <div className="trip-stat">
          <span className="trip-stat-label">現金還剩</span>
          <strong className="trip-stat-value">{foreign(trip.currency, summary.cash.remainingForeign)}</strong>
          <span className="trip-stat-meta">
            {lastExchange ? <>換 {foreign(trip.currency, summary.cash.exchangedForeign)}{summary.cash.rate ? ` · 匯率 ${Number(summary.cash.rate)}` : ""}</> : "還沒記換匯"}
            {editable && lastExchange && <> · <button type="button" className="trip-text-button" aria-label={`修改 ${monthDay(lastExchange.exchangedOn)} 的換匯`} onClick={() => setSheet({ kind: "exchange", exchange: lastExchange })}>修改換匯</button></>}
          </span>
        </div>
      </section>

      <section className={`trip-ticket${settled ? " is-settled" : ""}`} aria-label="結算">
        <div className="trip-ticket-top">
          <span className="trip-stat-label">{settled && trip.settledOn ? `已結清 ${monthDay(trip.settledOn)}` : "結算"}</span>
          <p className="trip-ticket-line">{ticketLine}</p>
          <strong className="trip-ticket-amount" data-stat="結算" data-text={balance.amount > 0 ? `${balanceText} ${ntd(balance.amount)}` : balanceText}>{ntd(balance.amount)}</strong>
        </div>
        <div className="trip-ticket-tear" aria-hidden="true" />
        <div className="trip-ticket-bottom">
          {isMember && !settled && <Button type="button" className="trip-settle-button" onClick={() => { setSettleOn(taipeiToday()); setActionError(""); setSheet({ kind: "settle" }); }}>結清</Button>}
          {isMember && settled && <Button type="button" variant="default" loading={busy} onClick={() => void act(`/api/v1/trips/${trip.tripId}/settlement`, { method: "DELETE" }, "已取消結清，兩邊的往來回到未結清")}>取消結清</Button>}
          <small>{settled ? "兩邊帳本的往來已一起結清" : "兩邊帳本的往來會一起結清"}</small>
        </div>
      </section>

      <section className="panel trip-expenses" aria-label="支出">
        <div className="trip-list-heading"><h2>支出</h2><span>{trip.expenses.length} 筆</span></div>
        {trip.expenses.length === 0 && <LedgerEmpty order={3} title="還沒有支出" description={editable ? "按「記一筆」開始記，兩人的那一份會自動分好" : "記下的支出會顯示在這裡"} />}
        {groups.map((group) => <div key={group.key} className="trip-day-group">
          <div className="trip-day-heading"><span>{group.label}</span><span>{plainAmount(group.total)}</span></div>
          <ul className="trip-expense-list">{group.items.map((expense) => {
            const meta = [tripMethodLabel(expense.method), expense.merchant, expense.payer === "companion" ? `${trip.companion.name}付` : null, expense.foreignAmount ? foreign(trip.currency, expense.foreignAmount) : null, splitLabel(trip, expense.split)].filter(Boolean).join(" · ");
            const content = <>
              <CategoryTile names={[tripCategoryLabel(expense.tripCategory)]} />
              <span className="trip-expense-main">
                <strong>{expense.title}</strong>
                <small>{meta}</small>
              </span>
              <span className="trip-expense-amount">
                <strong>{ntd(expense.twdAmount)}</strong>
                {expense.shares.companion > 0 && <small>{viewerName("companion")} {plainAmount(expense.shares.companion)}</small>}
              </span>
            </>;
            return <li key={expense.expenseId} data-expense={expense.title}>
              {editable ? <button type="button" className="trip-expense-row" aria-label={`修改 ${expense.title}`} onClick={() => setSheet({ kind: "expense", expense })}>{content}</button>
                : <div className="trip-expense-row">{content}</div>}
            </li>;
          })}</ul>
        </div>)}
      </section>

      <section className="panel trip-breakdown" aria-label="花在哪">
        <div className="trip-list-heading"><h2>花在哪</h2><span>新台幣</span></div>
        {summary.byCategory.length === 0 && <p className="trip-stat-meta">還沒有支出</p>}
        {[{ title: "分類", rows: categoryRows }, { title: "每天", rows: dayRows }].filter((group) => group.rows.length > 0).map((group) => <div key={group.title}>
          <h3 className="trip-rank-heading">{group.title}</h3>
          <ol className="trip-rank">{group.rows.map((row) => <li key={row.key}>
            <span className="trip-rank-label">{row.label}</span>
            <span className="trip-rank-track" aria-hidden="true"><span className={row.top ? "is-top" : undefined} style={{ width: `${Math.max(2, Math.round(row.twd / row.max * 100))}%` }} /></span>
            <span className="trip-rank-value">{plainAmount(row.twd)}</span>
          </li>)}</ol>
        </div>)}
      </section>
    </div>

    <Modal opened={sheet?.kind === "expense"} onClose={() => setSheet(null)} title={sheet?.kind === "expense" && sheet.expense ? `修改「${sheet.expense.title}」` : "記一筆"}>
      {sheet?.kind === "expense" && <TripExpenseForm key={sheet.expense?.expenseId ?? "new"} trip={trip} expense={sheet.expense} defaultSourceId={defaultSourceId}
        onSaved={(next) => applyTrip(next, sheet.expense ? "已更新，兩邊帳本一起改好了" : "已記下")} onCancel={() => setSheet(null)}
        onRecordExchange={() => setSheet({ kind: "exchange", exchange: null })} />}
    </Modal>
    <Modal opened={sheet?.kind === "exchange"} onClose={() => setSheet(null)} title={sheet?.kind === "exchange" && sheet.exchange ? "修改換匯" : "記換匯"}>
      {sheet?.kind === "exchange" && <TripExchangeForm trip={trip} exchange={sheet.exchange} onSaved={(next) => applyTrip(next, "換匯已更新，現金支出重新換算")} onCancel={() => setSheet(null)} />}
    </Modal>
    <Modal opened={sheet?.kind === "settle"} onClose={() => setSheet(null)} title="結清這趟旅行">
      <div className="form-stack" aria-label="確認結清">
        <p>{balance.amount > 0 ? `${balanceText} ${ntd(balance.amount)}，兩邊帳本的往來會一起結清。` : "目前互不相欠，結清後就不能再修改支出。"}</p>
        <TextInput type="date" label="結清日期" value={settleOn} onChange={(event) => setSettleOn(event.currentTarget.value)} />
        <p className="trip-field-hint">結清後支出會鎖住，要修改請先取消結清。</p>
        {actionError && <p className="form-error" role="alert">{actionError}</p>}
        <div className="transaction-edit-actions">
          <Button type="button" loading={busy} onClick={() => void act(`/api/v1/trips/${trip.tripId}/settlement`, json("POST", { settledOn: settleOn }, { "idempotency-key": crypto.randomUUID() }), "已結清，兩邊帳本的往來一起結清了")}>確認結清</Button>
          <Button type="button" variant="default" disabled={busy} onClick={() => setSheet(null)}>取消</Button>
        </div>
      </div>
    </Modal>
    <Modal opened={sheet?.kind === "mapping"} onClose={() => setSheet(null)} title="我的分類對應">
      {sheet?.kind === "mapping" && settings && <div className="form-stack">
        <p className="trip-field-hint">旅行分類要記到你帳本裡的哪個分類；改了之後，已記的紀錄也會跟著改。</p>
        <MappingFields categories={settings.categories} value={mapping ?? Object.fromEntries(trip.myCategoryMapping.map((item) => [item.tripCategory, item.category.categoryId])) as Record<TripCategory, string>} onChange={setMapping} />
        {actionError && <p className="form-error" role="alert">{actionError}</p>}
        <div className="transaction-edit-actions">
          <Button type="button" loading={busy} disabled={!mapping} onClick={() => mapping && void act(`/api/v1/trips/${trip.tripId}/category-mapping`, json("PUT", { items: Object.entries(mapping).map(([tripCategory, categoryId]) => ({ tripCategory, categoryId })) }), "分類對應已更新")}>儲存</Button>
          <Button type="button" variant="default" disabled={busy} onClick={() => setSheet(null)}>取消</Button>
        </div>
      </div>}
    </Modal>
    <Modal opened={sheet?.kind === "invitation"} onClose={() => setSheet(null)} title={`加入「${trip.name}」`}>
      {sheet?.kind === "invitation" && <InvitationPanel trip={trip} onJoined={() => { setSheet(null); void load(); }} onDeclined={() => router.push("/trips")} />}
    </Modal>
    <Modal opened={sheet?.kind === "delete"} onClose={() => setSheet(null)} title={`刪除「${trip.name}」？`}>
      <div className="form-stack">
        <p>兩邊帳本已記下的紀錄和往來款都會保留，只是不再跟這趟旅行連動。要先結清才能刪除。</p>
        {actionError && <p className="form-error" role="alert">{actionError}</p>}
        <div className="transaction-edit-actions">
          <Button type="button" color="brick" loading={busy} onClick={() => void act(`/api/v1/trips/${trip.tripId}`, { method: "DELETE", headers: { "if-match": `"${trip.version}"` } }, "", () => router.push("/trips"))}>確認刪除</Button>
          <Button type="button" variant="default" disabled={busy} onClick={() => setSheet(null)}>取消</Button>
        </div>
      </div>
    </Modal>
  </main>;
}

