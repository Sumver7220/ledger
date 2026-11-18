"use client";

import { useReadOnly } from "@/components/partner-view";
import { RecordsDayList } from "@/components/records-day-list";
import { RecordRow, recordKey } from "@/components/record-row";
import { Button } from "@mantine/core";
import { calendarAmount, ntd, plainAmount } from "@/lib/format";
import { formatLedgerMonth } from "@/lib/ledger-month";
import type { Schemas } from "@/contracts";

type DailyTotals = Schemas["DailyTotals"];

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

const pad = (value: number) => String(value).padStart(2, "0");

/** 日期格的可存取名稱，例如「11月5日，支出 320，收入 45,000」（ui-plan Accessibility）。 */
function dayLabel(month: number, day: number, totals: DailyTotals | undefined) {
  const parts: string[] = [];
  if (totals && totals.expense > 0) parts.push(`支出 ${plainAmount(totals.expense)}`);
  if (totals && totals.expense < 0) parts.push(`退款多於支出 ${plainAmount(totals.expense)}`);
  if (totals && totals.income > 0) parts.push(`收入 ${plainAmount(totals.income)}`);
  return `${month}月${day}日，${parts.length ? parts.join("，") : "沒有收支"}`;
}

export function dayTitle(date: string) {
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日（${weekday}）`;
}

/**
 * 所有紀錄的月曆檢視（002）：日期格顯示當天支出與收入，點日期在同一頁列出當天紀錄。
 * 金額只讀後端完整月份的 days；選中日期的明細另查有上限的分頁。
 */
export function RecordsCalendar({ month, today, days, completeItems, filterKey, selected, onSelect, onEdit, onAddEntry }: {
  month: string;
  today: string;
  days: DailyTotals[];
  completeItems?: Schemas["RecordItem"][];
  filterKey: string;
  selected: string;
  onSelect: (date: string) => void;
  onEdit: (transactionId: string) => void;
  onAddEntry: (date: string) => void;
}) {
  const readOnly = useReadOnly();
  const [year, monthNumber] = month.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const previousMonthDays = new Date(Date.UTC(year, monthNumber - 1, 0)).getUTCDate();
  const trailing = (7 - ((firstWeekday + daysInMonth) % 7)) % 7;
  const totalsByDate = new Map(days.map((day) => [day.date, day]));

  const selectedTotals = totalsByDate.get(selected);
  const dayItems = completeItems?.filter((item) => (item.transaction?.transactionDate ?? item.refund?.refundDate ?? item.debt?.occurredOn) === selected);
  const headParts: string[] = [];
  if (selectedTotals && selectedTotals.expense > 0) headParts.push(`支出 ${plainAmount(selectedTotals.expense)}`);
  if (selectedTotals && selectedTotals.expense < 0) headParts.push(`退款 ${plainAmount(selectedTotals.expense)}`);
  if (selectedTotals && selectedTotals.income > 0) headParts.push(`收入 ${plainAmount(selectedTotals.income)}`);

  return <div className="records-calendar">
    <div className="calendar-month" role="group" aria-label={`${formatLedgerMonth(month)}月曆`}>
      <div className="calendar-weekdays" aria-hidden="true">{WEEKDAYS.map((weekday) => <span key={weekday}>{weekday}</span>)}</div>
      <div className="calendar-days">
        {Array.from({ length: firstWeekday }, (_, index) => <span key={`before-${index}`} className="calendar-day outside" aria-hidden="true">
          <span className="calendar-day-number">{previousMonthDays - firstWeekday + 1 + index}</span>
        </span>)}
        {Array.from({ length: daysInMonth }, (_, index) => {
          const day = index + 1;
          const date = `${month}-${pad(day)}`;
          const totals = totalsByDate.get(date);
          return <button key={date} type="button" className="calendar-day" aria-label={dayLabel(monthNumber, day, totals)} aria-pressed={date === selected} aria-current={date === today ? "date" : undefined} onClick={() => onSelect(date)}>
            <span className="calendar-day-number">{day}</span>
            {totals && totals.expense !== 0 && <span className={`calendar-amount ${totals.expense > 0 ? "expense" : "income"}`} title={`${totals.expense > 0 ? "支出" : "退款多於支出"} ${ntd(totals.expense)}`}>{totals.expense > 0 ? "−" : "+"}{calendarAmount(totals.expense)}</span>}
            {totals && totals.income > 0 && <span className="calendar-amount income secondary" title={`收入 ${ntd(totals.income)}`}>+{calendarAmount(totals.income)}</span>}
          </button>;
        })}
        {Array.from({ length: trailing }, (_, index) => <span key={`after-${index}`} className="calendar-day outside" aria-hidden="true">
          <span className="calendar-day-number">{index + 1}</span>
        </span>)}
      </div>
      <p className="calendar-format-note">點選日期可看完整金額。</p>
    </div>
    <section className="calendar-day-detail" aria-label="當天紀錄" aria-live="polite">
      <div className="calendar-day-head"><h2>{dayTitle(selected)}</h2>{headParts.length > 0 && <span>{headParts.join("・")}</span>}</div>
      {dayItems ? dayItems.length
        ? <div className="record-list">{dayItems.map((item) => <RecordRow key={recordKey(item)} item={item} onEdit={onEdit} />)}</div>
        : <div className="empty-state calendar-empty"><h3>這天沒有紀錄</h3>{!readOnly && <Button variant="light" onClick={() => onAddEntry(selected)}>記一筆</Button>}</div>
        : <RecordsDayList key={`${filterKey}|${selected}`} filterKey={filterKey} selected={selected} onEdit={onEdit} onAddEntry={onAddEntry} />}
    </section>
  </div>;
}
