import type { Schemas } from "@/contracts";
import { ntd } from "@/lib/format";

export type Trip = Schemas["Trip"];
export type TripExpense = Schemas["TripExpense"];
export type TripCategory = Schemas["TripCategory"];
export type TripMethod = Schemas["TripPaymentMethod"];
export type TripParty = Schemas["TripParty"];
export type TripSplit = Schemas["TripSplit"];

export const TRIP_CATEGORIES: { value: TripCategory; label: string }[] = [
  { value: "food", label: "餐飲" },
  { value: "transport", label: "交通" },
  { value: "lodging", label: "住宿" },
  { value: "shopping", label: "購物" },
  { value: "tickets", label: "門票" },
  { value: "other", label: "其他" },
];

export const tripCategoryLabel = (value: TripCategory) => TRIP_CATEGORIES.find((item) => item.value === value)?.label ?? value;

export const TRIP_METHODS: { value: TripMethod; label: string }[] = [
  { value: "card", label: "刷卡" },
  { value: "cash", label: "現金" },
  { value: "twd", label: "台幣" },
];

export const tripMethodLabel = (value: TripMethod) => TRIP_METHODS.find((item) => item.value === value)?.label ?? value;

export const CURRENCIES: { value: string; label: string }[] = [
  { value: "HKD", label: "HKD 港幣" },
  { value: "JPY", label: "JPY 日圓" },
  { value: "KRW", label: "KRW 韓元" },
  { value: "USD", label: "USD 美元" },
  { value: "EUR", label: "EUR 歐元" },
  { value: "THB", label: "THB 泰銖" },
  { value: "SGD", label: "SGD 新加坡幣" },
  { value: "CNY", label: "CNY 人民幣" },
  { value: "MOP", label: "MOP 澳門幣" },
  { value: "GBP", label: "GBP 英鎊" },
];

const SYMBOLS: Record<string, string> = { HKD: "HK$", JPY: "¥", USD: "US$", EUR: "€", GBP: "£", KRW: "₩", SGD: "S$", THB: "฿", CNY: "CN¥", MOP: "MOP$" };

/** 外幣顯示：HK$1,186.3；沒有對應符號的幣別寫三碼。 */
export function foreign(currency: string, amount: string | number) {
  const value = Number(amount);
  const text = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(Math.abs(value));
  const symbol = SYMBOLS[currency];
  return `${value < 0 ? "−" : ""}${symbol ?? `${currency} `}${text}`;
}

export const partyName = (trip: Trip, party: TripParty) => (party === "owner" ? trip.owner.name : trip.companion.name);

export function splitLabel(trip: Trip, split: TripSplit) {
  return split === "equal" ? "平分" : `${partyName(trip, split)}的`;
}

/** 支出清單的摘要：外幣 · 台幣 · 怎麼分。 */
export function expenseSummary(trip: Trip, expense: TripExpense) {
  return [expense.foreignAmount ? foreign(trip.currency, expense.foreignAmount) : null, ntd(expense.twdAmount), splitLabel(trip, expense.split)]
    .filter(Boolean)
    .join(" · ");
}

/** 「11/25」這種短日期。 */
export const monthDay = (value: string) => `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}`;

/** 現金換算預覽：外幣 × 平均匯率，四捨五入到元（與後端同一規則）。 */
export function cashPreview(exchanges: Trip["exchanges"], foreignText: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(foreignText.trim()) || Number(foreignText) <= 0) return null;
  const twd = exchanges.reduce((sum, item) => sum + item.twdAmount, 0);
  const cents = exchanges.reduce((sum, item) => sum + Math.round(Number(item.foreignAmount) * 100), 0);
  if (cents <= 0) return null;
  const amountCents = Math.round(Number(foreignText) * 100);
  return { twd: Math.floor((2 * amountCents * twd + cents) / (2 * cents)), rate: twd * 100 / cents };
}

/** 各自負擔：平分時沒付錢的人負擔一半無條件捨去，付錢的人負擔其餘。 */
export function sharesOf(twd: number, payer: TripParty, split: TripSplit) {
  if (split === "owner") return { owner: twd, companion: 0 };
  if (split === "companion") return { owner: 0, companion: twd };
  const half = Math.floor(twd / 2);
  return payer === "owner" ? { owner: twd - half, companion: half } : { owner: half, companion: twd - half };
}
