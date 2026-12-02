const money = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 });

// 測試伺服器的時鐘是固定的（src/server/clock.ts）。伺服器端渲染時要用同一個時間，
// 否則畫面上的「本月」會和瀏覽器（測試也固定了時間）對不上，React 會丟掉整個畫面重畫。
// 正式環境不登記，伺服器與瀏覽器都用真實時間。
const serverClock = () => typeof window === "undefined" ? (globalThis as { __ledgerServerNow?: () => Date }).__ledgerServerNow : undefined;

export const taipeiToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(serverClock()?.() ?? new Date());

export const plainAmount = (value: number) => money.format(Math.abs(value));

export const ntd = (value: number) => `NT$ ${plainAmount(value)}`;

// 退款超過消費時，已使用可能是負的。
export const signedNtd = (value: number) => `${value < 0 ? "−" : ""}${ntd(value)}`;

// 總覽與所有紀錄列表上的數字不寫 NT$（2026-11-22 樣稿）；說明句仍用 ntd。
export const signedAmount = (value: number) => `${value < 0 ? "−" : ""}${plainAmount(value)}`;

// 畫面上的日期一律寫成「11 月 25 日」；不是今年的才加上年份。
export function shortDate(value: string) {
  const label = `${Number(value.slice(5, 7))} 月 ${Number(value.slice(8, 10))} 日`;
  return value.slice(0, 4) === taipeiToday().slice(0, 4) ? label : `${value.slice(0, 4)} 年 ${label}`;
}

// 月曆日期格的金額：一萬以上改以千為單位取整數寫成「15k」，一百萬以上寫成「1.2M」（002 FR-008）。
export function calendarAmount(value: number): string {
  const absolute = Math.abs(value);
  if (absolute < 10_000) return money.format(absolute);
  const thousands = Math.round(absolute / 1_000);
  if (thousands < 1_000) return `${thousands}k`;
  return `${Math.round(absolute / 100_000) / 10}M`;
}
