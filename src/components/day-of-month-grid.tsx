"use client";

import { Input } from "@mantine/core";
import { useId } from "react";

const DAYS = Array.from({ length: 31 }, (_, index) => index + 1);

/**
 * 每月扣款日：1–31 的格子，外觀跟日曆一樣但不分月份與星期，任何月份都點得到 31。
 * multiple 時點一下選取、再點一下取消；單選時點別天就換過去。value 由小到大。
 */
export function DayOfMonthGrid({ label, value, onChange, multiple = false, error, required }: {
  label: string;
  value: number[];
  /** 以前一個值算出新值，連點時才不會用到過期的選取。 */
  onChange: (update: (previous: number[]) => number[]) => void;
  multiple?: boolean;
  error?: string;
  required?: boolean;
}) {
  const errorId = useId();
  function toggle(day: number) {
    if (!multiple) { onChange(() => [day]); return; }
    onChange((previous) => previous.includes(day) ? previous.filter((item) => item !== day) : [...previous, day].sort((left, right) => left - right));
  }
  return <Input.Wrapper className="day-grid-field" label={label} withAsterisk={required} error={error} errorProps={{ id: errorId }}>
    <div className="day-grid" role="group" aria-label={label} aria-describedby={error ? errorId : undefined}>
      {DAYS.map((day) => <button key={day} type="button" className="day-grid-day" aria-pressed={value.includes(day)} aria-label={`${day} 日`} onClick={() => toggle(day)}>{day}</button>)}
    </div>
  </Input.Wrapper>;
}

/** 「5、20 日」這種寫法。 */
export const daysText = (days: number[]) => `${days.join("、")} 日`;
