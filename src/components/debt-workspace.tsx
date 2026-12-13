"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, SegmentedControl } from "@mantine/core";
import { LedgerEmpty } from "@/components/ledger-empty";
import type { Schemas } from "@/contracts";
import { counterpartyLabel, debtKindLabel, debtStatusLabel, settleVerb } from "@/lib/debt-labels";
import { money, shortDate } from "@/lib/format";
import { SettlementForm } from "@/components/debt-settlement-form";

type DebtItem = Schemas["DebtBoardItem"];
type Board = Schemas["DebtBoard"];
type Side = "receivable" | "payable";

// 有期限的排前面，越早到期越上面；沒有期限的維持原本由新到舊的順序。
const byDueDate = (a: DebtItem, b: DebtItem) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999");

function DebtRow({ item, today, settling, onOpen, onClose, onSettled }: {
  item: DebtItem;
  today: string;
  settling: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSettled: (detail: Schemas["DebtDetail"], amount: number) => void | Promise<void>;
}) {
  const verb = settleVerb(item.side);
  return <article className="debt-row">
    <div className="debt-row-main">
      <strong><Link className="debt-row-link" href={`/balances/${item.debtId}`}>{counterpartyLabel(item.counterparty)}</Link></strong>
      <small>{debtKindLabel(item)}・{shortDate(item.occurredOn)}{item.dueOn && item.remainingAmount > 0 ? `・到期 ${shortDate(item.dueOn)}` : ""}</small>
      <small>原始 {money(item.originalAmount)}・已結清 {money(item.settledAmount)}{item.refundOffsetAmount > 0 ? `・退款抵減 ${money(item.refundOffsetAmount)}` : ""}</small>
      {item.description && <small className="debt-row-note">{item.description}</small>}
    </div>
    <div className="debt-row-amount">
      <strong>{money(item.remainingAmount)}</strong>
      <small className={item.overdue ? "overdue" : undefined}>{item.remainingAmount > 0 ? "剩餘・" : ""}{debtStatusLabel(item, today)}</small>
    </div>
    <div className="debt-row-action">
      {item.remainingAmount > 0 && !settling && <Button type="button" variant="subtle" color="ledger" onClick={onOpen}>{verb}款項</Button>}
    </div>
    {settling && <SettlementForm debtId={item.debtId} verb={verb} remaining={item.remainingAmount} onSaved={onSettled} onCancel={onClose} />}
  </article>;
}

export function DebtWorkspace({ initialSide }: { initialSide?: Side }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [side, setSide] = useState<Side>(initialSide ?? "receivable");
  const [settlingDebtId, setSettlingDebtId] = useState<string | null>(null);
  const [showSettled, setShowSettled] = useState(false);
  const [notice, setNotice] = useState("");
  const latestLoad = useRef(0);
  const sideDecided = useRef(Boolean(initialSide));
  const listPanel = useRef<HTMLElement>(null);
  // 切換待收回／待歸還時，明細卡只長高不縮短，頁面才不會在滑鼠底下跳動。
  const switchSide = (next: Side) => {
    const panel = listPanel.current;
    if (panel) panel.style.minHeight = `${Math.max(panel.offsetHeight, parseFloat(panel.style.minHeight) || 0)}px`;
    setSide(next); setSettlingDebtId(null); setShowSettled(false); setNotice("");
  };

  const refresh = useCallback(async () => {
    const load = ++latestLoad.current;
    const response = await fetch("/api/v1/debts", { cache: "no-store" }).catch(() => null);
    if (load !== latestLoad.current) return;
    if (!response?.ok) { setLoadFailed(true); return; }
    const latest = await response.json() as Board;
    if (load !== latestLoad.current) return;
    setLoadFailed(false);
    setBoard(latest);
    // 第一次載入時，若只有待歸還就直接顯示，不要先讓人看到空的待收回。
    if (!sideDecided.current) {
      sideDecided.current = true;
      if (latest.receivable.total === 0 && latest.payable.total > 0) setSide("payable");
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(refresh);
    window.addEventListener("ledger:updated", refresh);
    return () => window.removeEventListener("ledger:updated", refresh);
  }, [refresh]);

  const items = board?.[side].items ?? [];
  const open = items.filter((item) => item.remainingAmount > 0).sort(byDueDate);
  const settled = items.filter((item) => item.remainingAmount === 0);
  const today = board?.asOf ?? "";

  const rowFor = (item: DebtItem) => <DebtRow
    key={item.debtId} item={item} today={today} settling={settlingDebtId === item.debtId}
    onOpen={() => { setSettlingDebtId(item.debtId); setNotice(""); }}
    onClose={() => setSettlingDebtId(null)}
    onSettled={async (detail, amount) => {
      setSettlingDebtId(null);
      setNotice(`已記下${settleVerb(item.side)} ${money(amount)}，${counterpartyLabel(item.counterparty)}還剩 ${money(detail.remainingAmount)}。`);
      await refresh();
    }}
  />;

  return <main id="main-content" tabIndex={-1} className="page-wrap debt-page">
    <div className="page-heading">
      <div><h1>往來款</h1><p>誰還欠你、你還欠誰，一次看清楚</p></div>
      <Button type="button" variant="light" color="ledger" onClick={() => window.dispatchEvent(new CustomEvent("ledger:open-entry", { detail: { entryType: "借款", debtDirection: side === "receivable" ? "lent" : "borrowed" } }))}>新增往來款</Button>
    </div>

    {loadFailed && <div className="notice-banner" role="alert"><p>目前無法載入往來款。{board ? "下面是上次載入的內容。" : ""}</p><Button type="button" variant="default" onClick={() => void refresh()}>重新載入</Button></div>}

    {(board || !loadFailed) && <><section className="panel debt-summary" aria-label="往來合計">
      <div className="budget-figures">
        <div className="budget-figure"><span className="budget-figure-label">待收回</span><strong className="debt-summary-value">{board ? money(board.receivable.total) : "—"}</strong>{board && <p>{board.receivable.items.filter((item) => item.remainingAmount > 0).length} 筆未結清</p>}</div>
        <div className="budget-figure"><span className="budget-figure-label">待歸還</span><strong className="debt-summary-value">{board ? money(board.payable.total) : "—"}</strong>{board && <p>{board.payable.items.filter((item) => item.remainingAmount > 0).length} 筆未結清</p>}</div>
      </div>
      <p className="debt-summary-note"><span>截至目前</span>・借款與還款不計入收入或支出。</p>
    </section>

    <section className="panel debt-list-panel page-fill" ref={listPanel}>
      <div className="debt-list-heading">
        <h2>往來明細</h2>
        <SegmentedControl value={side} onChange={(value) => switchSide(value as Side)} data={[{ value: "receivable", label: "待收回" }, { value: "payable", label: "待歸還" }]} aria-label="往來款類型" />
      </div>
      {notice && <p role="status" className="form-success debt-notice">{notice}</p>}
      {!board && !loadFailed && <p role="status" className="debt-loading">載入往來款中…</p>}
      {board && open.length === 0 && <LedgerEmpty className="debt-empty" order={3} title={side === "receivable" ? "沒有待收回的款項" : "沒有待歸還的款項"} description="新增借款或代墊後會顯示在這裡。" />}
      {open.length > 0 && <div className="debt-list">{open.map(rowFor)}</div>}
      {settled.length > 0 && <>
        <Button className="debt-settled-toggle" type="button" variant="subtle" color="gray" aria-expanded={showSettled} onClick={() => setShowSettled(!showSettled)}>{showSettled ? "收合已結清" : `已結清 ${settled.length} 筆`}</Button>
        {showSettled && <div className="debt-list">{settled.map(rowFor)}</div>}
      </>}
    </section></>}
  </main>;
}
