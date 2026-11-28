// 旅行的金額規則（specs/truth/features/backend/旅行/dsl.md）：外幣以「分」整數保存，台幣一律整數元。

export type TripParty = "owner" | "companion";
export type TripSplit = "equal" | "owner" | "companion";
export type TripMethod = "card" | "cash" | "twd";
export type TripCategory = "food" | "transport" | "lodging" | "shopping" | "tickets" | "other";

export const TRIP_CATEGORIES: readonly TripCategory[] = ["food", "transport", "lodging", "shopping", "tickets", "other"];
export const TRIP_CATEGORY_NAMES: Record<TripCategory, string> = {
  food: "餐飲", transport: "交通", lodging: "住宿", shopping: "購物", tickets: "門票", other: "其他",
};

// 目標版本低於 ES2020，不能寫 BigInt 字面值。
const B2 = BigInt(2), B100 = BigInt(100), B10000 = BigInt(10000);

const FOREIGN_PATTERN = /^\d+(\.\d{1,2})?$/;

/** "12.5" → 1250。格式不對、為 0 或超過範圍時回 null。 */
export function parseForeignCents(value: string): number | null {
  if (!FOREIGN_PATTERN.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 2_000_000_000) return null;
  return cents;
}

/** 1250 → "12.5"、100000 → "1000"；可為負數。 */
export function formatForeign(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = abs % 100;
  if (fraction === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(fraction).padStart(2, "0").replace(/0$/, "")}`;
}

export type ExchangeTotals = { twd: number; cents: number };

export function exchangeTotals(exchanges: ReadonlyArray<{ twdAmount: number; foreignAmountCents: number }>): ExchangeTotals {
  return exchanges.reduce((sum, item) => ({ twd: sum.twd + item.twdAmount, cents: sum.cents + item.foreignAmountCents }), { twd: 0, cents: 0 });
}

/** 現金支出的台幣：外幣 × (Σ台幣 ÷ Σ外幣)，四捨五入到元；以整數運算避免浮點誤差。沒有換匯時回 null。 */
export function cashTwd(cents: number, totals: ExchangeTotals): number | null {
  if (totals.cents <= 0) return null;
  const numerator = BigInt(cents) * BigInt(totals.twd) * B2 + BigInt(totals.cents);
  return Number(numerator / (BigInt(totals.cents) * B2));
}

/** 現金匯率字串，四捨五入到小數四位，例如 "4.0571"；沒有換匯時回 null。 */
export function cashRateString(totals: ExchangeTotals): string | null {
  if (totals.cents <= 0) return null;
  // 匯率 = twd / (cents / 100)；乘 10000 後四捨五入。
  const scaled = (BigInt(totals.twd) * B100 * B10000 * B2 + BigInt(totals.cents)) / (BigInt(totals.cents) * B2);
  const whole = scaled / B10000;
  const fraction = scaled % B10000;
  return `${whole}.${fraction.toString().padStart(4, "0")}`;
}

/** 各自負擔：平分時沒付錢的人負擔 ⌊T/2⌋，付錢的人負擔其餘。 */
export function tripShares(twd: number, payer: TripParty, split: TripSplit): Record<TripParty, number> {
  if (split === "owner") return { owner: twd, companion: 0 };
  if (split === "companion") return { owner: 0, companion: twd };
  const half = Math.floor(twd / 2);
  return payer === "owner" ? { owner: twd - half, companion: half } : { owner: half, companion: twd - half };
}

export type LedgerPosting =
  | { kind: "expense"; amount: number }
  | { kind: "split_payment"; paymentTotal: number; amount: number; debtAmount: number }
  | { kind: "paid_by_other"; amount: number };

/** 依入帳規則決定某一方帳本要記什麼；不需要記時回 null。 */
export function postingFor(party: TripParty, twd: number, payer: TripParty, split: TripSplit): LedgerPosting | null {
  const shares = tripShares(twd, payer, split);
  const other: TripParty = party === "owner" ? "companion" : "owner";
  if (party === payer) {
    if (shares[other] === 0) return { kind: "expense", amount: twd };
    return { kind: "split_payment", paymentTotal: twd, amount: shares[party], debtAmount: shares[other] };
  }
  if (shares[party] === 0) return null;
  return { kind: "paid_by_other", amount: shares[party] };
}

export type SummaryExpense = { spentOn: string; tripCategory: TripCategory; method: TripMethod; foreignAmountCents: number | null; twdAmount: number; payer: TripParty; split: TripSplit };

/** 旅行頁的統計（不含結算；結算依往來剩餘金額另算）。 */
export function tripStatistics(expenses: readonly SummaryExpense[], exchanges: ReadonlyArray<{ twdAmount: number; foreignAmountCents: number }>, startDate: string) {
  let twd = 0, foreign = 0, owner = 0, companion = 0, cashCents = 0;
  const byCategory = new Map<TripCategory, number>();
  const byDay = new Map<string | null, number>();
  for (const expense of expenses) {
    twd += expense.twdAmount;
    if (expense.method !== "twd" && expense.foreignAmountCents !== null) foreign += expense.foreignAmountCents;
    if (expense.method === "cash" && expense.foreignAmountCents !== null) cashCents += expense.foreignAmountCents;
    const shares = tripShares(expense.twdAmount, expense.payer, expense.split);
    owner += shares.owner;
    companion += shares.companion;
    byCategory.set(expense.tripCategory, (byCategory.get(expense.tripCategory) ?? 0) + expense.twdAmount);
    const day = expense.spentOn < startDate ? null : expense.spentOn;
    byDay.set(day, (byDay.get(day) ?? 0) + expense.twdAmount);
  }
  const totals = exchangeTotals(exchanges);
  return {
    totals: { twd, foreign: formatForeign(foreign) },
    shares: { owner, companion },
    byCategory: [...byCategory.entries()]
      .sort((a, b) => b[1] - a[1] || TRIP_CATEGORIES.indexOf(a[0]) - TRIP_CATEGORIES.indexOf(b[0]))
      .map(([tripCategory, amount]) => ({ tripCategory, twd: amount })),
    byDay: [...byDay.entries()]
      .sort((a, b) => (a[0] === null ? -1 : b[0] === null ? 1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([date, amount]) => ({ date, twd: amount })),
    cash: {
      exchangedForeign: formatForeign(totals.cents),
      exchangedTwd: totals.twd,
      rate: cashRateString(totals),
      spentForeign: formatForeign(cashCents),
      remainingForeign: formatForeign(totals.cents - cashCents),
    },
  };
}
