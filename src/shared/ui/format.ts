import { taipeiDate } from "@/shared/domain/taipei-date";

const numberFormat = new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 0 });

// 測試伺服器的時鐘是固定的（src/shared/server/clock.ts）。伺服器端渲染時要用同一個時間，
// 否則畫面上的「本月」會和瀏覽器（測試也固定了時間）對不上，React 會丟掉整個畫面重畫。
// 正式環境不登記，伺服器與瀏覽器都用真實時間。
const serverClock = () => typeof window === "undefined" ? (globalThis as { __ledgerServerNow?: () => Date }).__ledgerServerNow : undefined;

export const taipeiToday = () => taipeiDate(serverClock()?.() ?? new Date());

const dateTimeFormat = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
/** 台北時間的月日與時分，用在到期時間、最近使用時間。 */
export const taipeiDateTime = (iso: string) => dateTimeFormat.format(new Date(iso));

/** 只有數字（絕對值、千分位）；畫面上的金額請用 money，這個留給月曆格與需要純數字的地方。 */
export const plainAmount = (value: number) => numberFormat.format(Math.abs(value));

// 畫面上的台幣金額一律寫成「$1,200」，不再只有數字（2026-12-13）；月曆日期格用 calendarAmount，只寫數字。
export const money = (value: number) => `$${plainAmount(value)}`;

// 負數寫成「−$300」：減號在 $ 前面（退款超過消費時，已使用可能是負的）。
export const signedMoney = (value: number) => `${value < 0 ? "−" : ""}${money(value)}`;

// 收入、正的結餘寫成「+$1,200」，負的寫成「−$300」。
export const plusMoney = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${money(value)}`;

// 旅行頁同時有外幣，台幣維持「NT$ 1,230」，才分得出和 HK$、US$ 的差別。
export const ntd = (value: number) => `NT$ ${plainAmount(value)}`;

// 畫面上的日期一律寫成「11 月 25 日」；不是今年的才加上年份。
export function shortDate(value: string) {
  const label = `${Number(value.slice(5, 7))} 月 ${Number(value.slice(8, 10))} 日`;
  return value.slice(0, 4) === taipeiToday().slice(0, 4) ? label : `${value.slice(0, 4)} 年 ${label}`;
}

// 月曆日期格的金額：一萬以上改以千為單位取整數寫成「15k」，一百萬以上寫成「1.2M」（002 FR-008）。
export function calendarAmount(value: number): string {
  const absolute = Math.abs(value);
  if (absolute < 10_000) return numberFormat.format(absolute);
  const thousands = Math.round(absolute / 1_000);
  if (thousands < 1_000) return `${thousands}k`;
  return `${Math.round(absolute / 100_000) / 10}M`;
}

// 列表上的收支標題：有商家時寫「商家・項目」，只看「訂閱」「午餐」分不出是哪一筆（2026-12-13）。
// 商家和項目相同時只寫一次（Apple Pay 只帶商家時，項目就是商家）。
export function recordTitle(title: string, merchant?: string | null) {
  const shop = merchant?.trim();
  if (!shop || shop.toLowerCase() === title.trim().toLowerCase()) return title;
  return `${shop}・${title}`;
}
