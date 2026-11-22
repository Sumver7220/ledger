"use client";

import Link from "next/link";
import { createContext, useContext } from "react";
import { Zap } from "lucide-react";
import { ntd, plainAmount } from "@/lib/format";
import { counterpartyLabel } from "@/lib/debt-labels";
import type { Schemas } from "@/contracts";
import { categoryPath } from "@/lib/categories";
import { detailHref } from "@/lib/detail-return";
import { CategoryTile } from "@/components/category-tile";

type RecordItem = Schemas["RecordsPage"]["items"][number];

/** 列表與月曆當天明細共用的鍵值。 */
export const recordKey = (item: RecordItem) =>
  item.refund?.refundId ?? item.debt?.debtId ?? item.transaction?.transactionId ?? "";

/** 列表所在頁面的網址；進入明細的連結會帶上它，明細頁才能返回原情境（F07）。 */
export const DetailReturnContext = createContext<string | null>(null);

/** 所有紀錄的一列：收支、往來或退款（列表與月曆當天明細共用）。日期由列表的日期標題或當天明細標題顯示，列裡不重複；未對帳是常態，只標已對帳。 */
// 補充說明裡的金額不能在「NT$」和數字中間斷行（窄螢幕時會變成「NT$ ↵1,200」）。
function Money({ value }: { value: number }) {
  return <span className="nowrap">{ntd(value)}</span>;
}

// 列表金額不寫 NT$：支出不加負號、用支出色，收入加「+」；往來款是待收付餘額，維持 NT$（2026-11-22）。
// 整列連到明細頁；要修改就進明細頁按「修改」，列上不再放按鈕（2026-11-22）。
export function RecordRow({ item }: { item: RecordItem }) {
  const returnTo = useContext(DetailReturnContext);
  // 退款依退款日期列出，合計扣掉的退款才找得到是哪一筆（002 FR-017）。
  if (item.refund) return <article className="record-row">
    <CategoryTile names={["退款"]} kind="income" />
    <div className="record-main"><strong><Link href={detailHref(item.refund.transactionId, returnTo)}>退款・{item.refund.transactionTitle}</Link></strong><div className="record-meta"><span>退款</span></div></div>
    <strong className="record-amount income">+{plainAmount(item.refund.selfAmount)}</strong>
  </article>;
  if (item.debt) return <article className="record-row">
    <CategoryTile names={["往來"]} />
    <div className="record-main"><strong><Link href={`/balances/${item.debt.debtId}`}>{counterpartyLabel(item.debt.counterparty)}</Link></strong><div className="record-meta"><span>往來款</span><span>{item.debt.status === "settled" ? "已結清" : item.debt.overdue ? "已逾期" : "未結清"}</span></div><small>原始金額 {ntd(item.debt.originalAmount)}</small></div>
    <strong className="record-amount">{ntd(item.debt.remainingAmount)}</strong>
  </article>;
  const { transaction } = item;
  if (!transaction) return null;
  const refundable = transaction.kind === "expense" || transaction.kind === "split_payment";
  return <article className="record-row">
    <CategoryTile names={[transaction.category?.name, transaction.category?.parentName, transaction.title]} kind={transaction.kind === "income" ? "income" : "expense"} />
    <div className="record-main"><strong><Link href={detailHref(transaction.transactionId, returnTo)}>{transaction.title}</Link></strong><div className="record-meta"><span>{transaction.merchant && <span className="record-merchant">{transaction.merchant}・</span>}{transaction.category ? categoryPath(transaction.category) : transaction.kind === "income" ? "收入" : "未分類"}</span>{transaction.reconciliationStatus === "reconciled" && <span>已對帳</span>}{transaction.channel === "shortcut" && <span className="record-source" title="捷徑記帳"><Zap strokeWidth={2} aria-hidden="true" /><span className="visually-hidden">來源 </span><span className="record-source-text">捷徑</span></span>}</div>
      {transaction.kind === "split_payment" && <><small>付款合計 <Money value={transaction.paymentTotal ?? 0} />・自己分攤 <Money value={transaction.amount} /></small>{transaction.shares.map((share) => <small key={share.debtId}>{counterpartyLabel(share.counterparty)} 分攤 <Money value={share.amount} />・已還 <Money value={share.settledAmount} /></small>)}</>}
      {transaction.kind === "paid_by_other" && transaction.paidByOther && <small>由 {counterpartyLabel(transaction.paidByOther.payer)} 代付・待還 <Money value={transaction.paidByOther.remainingAmount} /> / <Money value={transaction.paidByOther.amount} /></small>}
      {refundable && transaction.refundedTotal > 0 && <small>已退款 <Money value={transaction.refundedTotal} />・可退 <Money value={transaction.refundableAmount} /></small>}
    </div>
    <strong className={`record-amount ${transaction.kind === "income" ? "income" : "expense"}`}>{transaction.kind === "income" ? "+" : ""}{plainAmount(transaction.amount)}</strong>
  </article>;
}
