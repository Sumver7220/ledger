import { describe, expect, it } from "vitest";
import { entryMessage, matchCardToSource, numberedLabels, parseShortcutAmount, paymentMethodForSource } from "../../src/features/shortcut/domain/shortcut-entry";

describe("捷徑金額", () => {
  it.each([
    [120, 120],
    ["120", 120],
    ["NT$1,234.00", 1234],
    ["NT$ 85", 85],
    ["$85.00", 85],
    ["85 元", 85],
    ["TWD 2,000", 2000],
    ["＄１２０", 120],
    ["NT$ 1,234.00", 1234],
  ])("%j → %d 元", (raw, amount) => {
    expect(parseShortcutAmount(raw)).toEqual({ ok: true, amount });
  });

  it.each([0, -5, 12.5, "0", "NT$0.00", "NT$12.50", "-85", "abc", "", "1 / 2", null, undefined, 2_000_000_001])("%j 不是正整數元", (raw) => {
    expect(parseShortcutAmount(raw)).toEqual({ ok: false, code: "AMOUNT_INVALID" });
  });

  it.each(["US$12.50", "JP¥1,200", "¥1200", "€9.90", "HK$30", "1,200円", "USD 5"])("%s 是外幣", (raw) => {
    expect(parseShortcutAmount(raw)).toMatchObject({ ok: false, code: "FOREIGN_CURRENCY" });
  });
});

describe("選單標籤", () => {
  it("同名依建立順序從第 2 個開始編號", () => {
    const labels = numberedLabels([
      { id: "a", label: "餐飲" },
      { id: "b", label: "交通" },
      { id: "c", label: "餐飲" },
      { id: "d", label: "餐飲" },
    ]);
    expect([...labels.values()]).toEqual(["餐飲", "交通", "餐飲（2）", "餐飲（3）"]);
  });
});

describe("Apple Pay 卡片對應付款來源", () => {
  const sources = [
    { id: "cash", name: "現金" },
    { id: "cube", name: "國泰 CUBE" },
    { id: "pi", name: "玉山 Pi 卡" },
  ];

  it("名稱相同（忽略大小寫與空白）", () => {
    expect(matchCardToSource("國泰cube", sources)?.id).toBe("cube");
  });

  it("付款來源的每個詞都出現在卡片名稱中", () => {
    expect(matchCardToSource("國泰世華 CUBE 卡", sources)?.id).toBe("cube");
  });

  it("卡片名稱的每個詞都出現在付款來源名稱中", () => {
    expect(matchCardToSource("Pi", sources)?.id).toBe("pi");
  });

  it("對應不到時為 null", () => {
    expect(matchCardToSource("台新 Richart", sources)).toBeNull();
    expect(matchCardToSource("  ", sources)).toBeNull();
  });

  it("多個對應時取名稱最長的", () => {
    expect(matchCardToSource("國泰世華 CUBE 卡", [{ id: "short", name: "CUBE" }, { id: "long", name: "國泰 CUBE" }])?.id).toBe("long");
  });

  it("名稱一樣長分不出來時視為對應不到", () => {
    expect(matchCardToSource("國泰世華 CUBE 卡", [{ id: "a", name: "國泰" }, { id: "b", name: "世華" }])).toBeNull();
  });
});

describe("付款管道", () => {
  it.each([
    [{ name: "現金", sourceType: "cash" }, "cash"],
    [{ name: "國泰 CUBE", sourceType: "credit_card" }, "credit_card"],
    [{ name: "薪轉帳戶", sourceType: "bank_account" }, "bank_transfer"],
    [{ name: "LINE Pay", sourceType: "e_wallet" }, "line_pay"],
    [{ name: "linepay 錢包", sourceType: "e_wallet" }, "line_pay"],
    [{ name: "街口", sourceType: "e_wallet" }, "other"],
    [{ name: "悠遊卡", sourceType: "other" }, "other"],
  ])("%j → %s", (source, method) => {
    expect(paymentMethodForSource(source)).toBe(method);
  });
});

describe("捷徑結果訊息", () => {
  it("顯示收支、千分位金額與分類", () => {
    expect(entryMessage({ kind: "expense", amount: 1234, categoryLabel: "餐飲 › 早餐" })).toBe("已記下 支出 $1,234 餐飲 › 早餐");
    expect(entryMessage({ kind: "income", amount: 5000, categoryLabel: "獎金" })).toBe("已記下 收入 $5,000 獎金");
  });

  it("卡片沒有對應時提醒到網站補上", () => {
    expect(entryMessage({ kind: "expense", amount: 85, categoryLabel: "餐飲", unmatchedCard: "台新 Richart" }))
      .toBe("已記下 支出 $85 餐飲。卡片「台新 Richart」沒有對應的付款來源，請到網站補上");
  });
});
