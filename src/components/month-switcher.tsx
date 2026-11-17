"use client";

import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { ActionIcon, Button, Popover, UnstyledButton } from "@mantine/core";
import { MonthPicker } from "@mantine/dates";
import { formatLedgerMonth } from "@/lib/ledger-month";

export function shiftMonth(month: string, amount: number) {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + amount, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * 總覽、所有紀錄、月預算、固定與分期共用的月份切換：‹ 月份 ›，中間點開可直接挑月份。
 * value 為 null 時代表沒有限定月份（只有所有紀錄會用到），這時箭頭停用，用「回到本月」或點開挑月份。
 */
export function MonthSwitcher({ value, onChange, currentMonth, label, emptyLabel = "全部月份", allowEmpty = false }: {
  value: string | null;
  onChange: (month: string | null) => void;
  currentMonth: string;
  /** 中間按鈕的無障礙名稱，例如「預算月份」。 */
  label: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const base = value ?? currentMonth;
  const pick = (month: string | null) => { setOpen(false); onChange(month); };
  return <div className="month-picker">
    {value !== currentMonth && <Button variant="subtle" color="ledger" className="month-picker-return" onClick={() => pick(currentMonth)}>回到本月</Button>}
    <div className="month-switcher" role="group" aria-label="切換月份">
      <ActionIcon variant="subtle" color="gray" aria-label="上一個月" disabled={!value} onClick={() => value && pick(shiftMonth(value, -1))}><ChevronLeft size={18} strokeWidth={1.8} /></ActionIcon>
      <Popover opened={open} onChange={setOpen} position="bottom" shadow="md" withinPortal trapFocus returnFocus>
        <Popover.Target>
          <UnstyledButton className="month-switcher-label" aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((state) => !state)}>
            <strong>{value ? formatLedgerMonth(value) : emptyLabel}</strong>
            <CalendarDays size={15} strokeWidth={1.8} aria-hidden="true" />
          </UnstyledButton>
        </Popover.Target>
        <Popover.Dropdown>
          <MonthPicker value={`${base}-01`} onChange={(next) => { if (next) pick(next.slice(0, 7)); }} defaultLevel="year" maxLevel="year" monthsListFormat="M月" yearLabelFormat="YYYY年" ariaLabels={{ nextYear: "下一年", previousYear: "上一年" }} />
          {allowEmpty && value && <Button variant="subtle" color="gray" fullWidth mt={6} onClick={() => pick(null)}>{emptyLabel}</Button>}
        </Popover.Dropdown>
      </Popover>
      <ActionIcon variant="subtle" color="gray" aria-label="下一個月" disabled={!value} onClick={() => value && pick(shiftMonth(value, 1))}><ChevronRight size={18} strokeWidth={1.8} /></ActionIcon>
    </div>
  </div>;
}
