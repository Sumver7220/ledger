// iPhone 捷徑記帳的純規則：金額文字解析、選單標籤、Apple Pay 卡片對應付款來源、結果訊息。

export const MAX_AMOUNT = 2_000_000_000;

export type AmountResult =
  | { ok: true; amount: number }
  | { ok: false; code: "AMOUNT_INVALID" }
  | { ok: false; code: "FOREIGN_CURRENCY"; text: string };

// 台幣的寫法：NT$、NTD、TWD、NT、$，可再加「元」。
const TWD_MARKERS = new Set(["", "$", "NT$", "NTD", "TWD", "NT", "TWD$", "新台幣", "台幣"]);

/**
 * 捷徑送來的金額：整數，或 Apple Pay 交易的金額文字（`NT$1,234.00`、`$85`、`85 元`）。
 * 小數部分必須為 0；帶其他貨幣（US$、JP¥、€…）時回 FOREIGN_CURRENCY，讓捷徑提醒改到網站手動記。
 */
export function parseShortcutAmount(raw: unknown): AmountResult {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0 && raw <= MAX_AMOUNT ? { ok: true, amount: raw } : { ok: false, code: "AMOUNT_INVALID" };
  }
  if (typeof raw !== "string") return { ok: false, code: "AMOUNT_INVALID" };

  // NFKC 把全形數字與符號（＄、１２０）轉成半形；\s 也涵蓋金額格式常用的不換行空白。
  const text = raw.normalize("NFKC").trim();
  const compact = text.replace(/\s/g, "");
  const numbers = compact.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  if (numbers.length !== 1) return { ok: false, code: "AMOUNT_INVALID" };

  const [number] = numbers;
  const marker = compact.replace(number, "").replace(/元整?$/, "").toUpperCase();
  if (marker.includes("-")) return { ok: false, code: "AMOUNT_INVALID" };
  if (!TWD_MARKERS.has(marker)) {
    // 其他文字或貨幣符號（US$、JP¥、€、円…）都當成外幣。
    return /[\p{L}\p{Sc}]/u.test(marker) ? { ok: false, code: "FOREIGN_CURRENCY", text } : { ok: false, code: "AMOUNT_INVALID" };
  }

  const [whole, fraction = ""] = number.replace(/,/g, "").split(".");
  if (/[^0]/.test(fraction)) return { ok: false, code: "AMOUNT_INVALID" };
  const amount = Number(whole);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_AMOUNT ? { ok: true, amount } : { ok: false, code: "AMOUNT_INVALID" };
}

/**
 * 選單標籤：相同標籤依建立順序編號，第 2 個起加「（2）」。
 * `items` 須已依建立順序排好；回傳識別 → 標籤。
 */
export function numberedLabels(items: ReadonlyArray<{ id: string; label: string }>) {
  const seen = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const { id, label } of items) {
    const index = (seen.get(label) ?? 0) + 1;
    seen.set(label, index);
    labels.set(id, index === 1 ? label : `${label}（${index}）`);
  }
  return labels;
}

const compactName = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
const nameWords = (value: string) => value.normalize("NFKC").toLowerCase().split(/[\s\-_·・.,，、()（）]+/).filter(Boolean);
const containsAllWords = (words: string[], target: string) => words.length > 0 && words.every((word) => target.includes(word));

/**
 * Apple Pay 卡片名稱對應付款來源：名稱完全相同（忽略大小寫與空白）優先；
 * 否則付款來源名稱的每個詞都出現在卡片名稱中（或反過來）就算對應，多個時取名稱最長的，仍分不出時視為對應不到。
 */
export function matchCardToSource<T extends { id: string; name: string }>(card: string, sources: ReadonlyArray<T>): T | null {
  const cardCompact = compactName(card);
  if (!cardCompact) return null;
  const exact = sources.find((source) => compactName(source.name) === cardCompact);
  if (exact) return exact;

  const cardWords = nameWords(card);
  const candidates = sources.filter((source) => {
    const sourceCompact = compactName(source.name);
    return containsAllWords(nameWords(source.name), cardCompact) || containsAllWords(cardWords, sourceCompact);
  });
  if (!candidates.length) return null;
  const longest = Math.max(...candidates.map((source) => compactName(source.name).length));
  const best = candidates.filter((source) => compactName(source.name).length === longest);
  return best.length === 1 ? best[0] : null;
}

export type ShortcutPaymentMethod = "cash" | "credit_card" | "line_pay" | "bank_transfer" | "other";

/** 付款管道依付款來源類型；電子支付名稱含 LINE Pay 時為 LINE Pay。 */
export function paymentMethodForSource(source: { name: string; sourceType: string }): ShortcutPaymentMethod {
  if (source.sourceType === "e_wallet" && /line\s*pay/i.test(source.name.normalize("NFKC"))) return "line_pay";
  if (source.sourceType === "credit_card") return "credit_card";
  if (source.sourceType === "bank_account") return "bank_transfer";
  if (source.sourceType === "cash") return "cash";
  return "other";
}

/** 捷徑顯示的簡短結果：收支、金額與分類，例如「已記下 支出 $120 餐飲 › 早餐」。 */
export function entryMessage(input: { kind: "expense" | "income"; amount: number; categoryLabel: string; unmatchedCard?: string }) {
  const base = `已記下 ${input.kind === "income" ? "收入" : "支出"} $${input.amount.toLocaleString("en-US")} ${input.categoryLabel}`;
  return input.unmatchedCard ? `${base}。卡片「${input.unmatchedCard}」沒有對應的付款來源，請到網站補上` : base;
}
