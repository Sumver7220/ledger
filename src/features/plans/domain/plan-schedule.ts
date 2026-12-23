/**
 * 固定支出的扣款排程（2026-11-25）。
 *
 * 每月幾號：可以選多天。當月沒有的日子排到月底，排完撞在同一天的那個月只算一期。
 * 期別編號：第 N 個月（從開始月份算起，1 起算）的第 k 個日子（由小到大，0 起算）是 (N - 1) × 天數 + k + 1。
 * 只選一天時就是 N，和改版前相同，所以舊資料與舊的期別都不用動。
 * 撞在同一天時留下較小的日子那一期，被併掉的編號那個月就空著。
 */

export type MonthSlot = { dayIndex: number; dueDate: string; movedToMonthEnd: boolean };

/** 由小到大、去掉重複。 */
export function normalizeDays(days: number[]) {
  return [...new Set(days)].sort((left, right) => left - right);
}

export const validDay = (day: number) => Number.isInteger(day) && day >= 1 && day <= 31;

function lastDayOf(month: string) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
}

/** 某個月實際的扣款日；days 必須已經由小到大排好。 */
export function monthSlots(month: string, days: number[]): MonthSlot[] {
  const lastDay = lastDayOf(month);
  const slots: MonthSlot[] = [];
  days.forEach((day, dayIndex) => {
    const actual = Math.min(day, lastDay);
    const dueDate = `${month}-${String(actual).padStart(2, "0")}`;
    if (slots.some((slot) => slot.dueDate === dueDate)) return;
    slots.push({ dayIndex, dueDate, movedToMonthEnd: actual !== day });
  });
  return slots;
}

export function monthlySequence(monthNumber: number, dayIndex: number, dayCount: number) {
  return (monthNumber - 1) * dayCount + dayIndex + 1;
}

/** 從 startMonth 到 month 是第幾個月（同月為 1）。 */
export function monthNumber(startMonth: string, month: string) {
  const [startYear, startNumber] = startMonth.split("-").map(Number);
  const [year, number] = month.split("-").map(Number);
  return (year - startYear) * 12 + (number - startNumber) + 1;
}
