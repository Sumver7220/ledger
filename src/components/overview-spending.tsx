"use client";

import Link from "next/link";
import { Button, Skeleton, Stack } from "@mantine/core";
import { ntd, signedAmount, signedNtd } from "@/lib/format";
import { analysisHref } from "@/lib/analysis-url";
import { sortSpendingGroups } from "@/lib/spending-sort";
import { recordsHref, useMonthlySpending } from "@/components/monthly-spending-view";
import { CategoryTile } from "@/components/category-tile";

const TOP_CATEGORIES = 3;

/**
 * 總覽「花在哪裡」（N01 規格 4.4）：所選月份前三個大類＋前往花費分析。
 * 獨立請求 GET /analysis/month?groups=category（P3）；載入或失敗都只影響本區塊，月支出與預算照常顯示。
 */
export function OverviewSpending({ month, monthWord }: { month: string; monthWord: string }) {
  const { data, error, retry } = useMonthlySpending(month, true, "category");
  const analysisLink = <Link className="text-link" href={analysisHref({ mode: "month", month, by: "category", sort: "amount", all: false })!}>查看花費分析</Link>;
  const heading = <div className="section-title"><h2>花在哪裡</h2>{analysisLink}</div>;

  if (error) return <section className="panel overview-spending" aria-label="花在哪裡">
    {heading}
    <div className="overview-spending-body overview-spending-message" role="alert">
      <p>目前無法載入花在哪裡。</p>
      <Button type="button" variant="default" onClick={retry}>重試</Button>
    </div>
  </section>;

  if (!data) return <section className="panel overview-spending" aria-label="花在哪裡" aria-busy="true">
    {heading}
    <Stack className="overview-spending-body" gap={8} role="status" aria-label="正在載入花在哪裡">
      {Array.from({ length: TOP_CATEGORIES }, (_, index) => <Skeleton key={index} height={36} />)}
    </Stack>
  </section>;

  const { totals } = data;
  // 沒有任何消費或退款事件才省略；只有退款或淨額 0 時仍要說明，不能看起來像沒有紀錄。
  if (totals.expenseCount === 0 && totals.refundCount === 0) return null;

  const top = sortSpendingGroups((data.groups.category ?? []).filter((group) => group.inSelectedMonth), "amount").slice(0, TOP_CATEGORIES);
  const note = totals.expenseCount === 0
    ? `${monthWord}只有退款，淨額 ${signedNtd(totals.expense)}（退款 ${totals.refundCount} 筆）`
    : totals.expense === 0 ? `${monthWord}消費與退款相抵，淨額 ${ntd(0)}` : null;

  return <section className="panel overview-spending" aria-label="花在哪裡">
    {heading}
    <div className="overview-spending-body">
      {note
        ? <p className="overview-spending-message">{note}</p>
        : <ul className="spending-list" aria-label={`${monthWord}前三個分類`}>{top.map((group) => <li className="spending-row" key={group.key}>
          <CategoryTile names={[group.label]} />
          <Link className="spending-row-main" href={recordsHref({ kind: "month", month: data.month }, group.filter)}
            aria-label={`${group.label}，${signedNtd(group.month.expense)}，消費 ${group.month.expenseCount} 筆${group.month.refundCount > 0 ? `、退款 ${group.month.refundCount} 筆` : ""}`}>
            <span className="spending-row-name">{group.label}</span>
            <span className="spending-row-figures"><strong>{signedAmount(group.month.expense)}</strong><small>{group.month.expenseCount} 筆</small></span>
          </Link>
          <span className="spending-share" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, (group.month.expense / totals.expense) * 100))}%` }} /></span>
        </li>)}</ul>}
    </div>
  </section>;
}
