import { describe, expect, it } from "vitest";
import { searchAmount } from "../../src/features/reports/domain/search-amount";
import { suggestedPaymentMethod } from "../../src/shared/domain/payment-methods";

describe("search amount parsing", () => {
  it("reads plain, comma and NT$ amounts as the same integer", () => {
    expect(searchAmount("1500")).toBe(1500);
    expect(searchAmount("1,500")).toBe(1500);
    expect(searchAmount("NT$ 1,500")).toBe(1500);
    expect(searchAmount(" nt$1500 ")).toBe(1500);
  });
  it("keeps text, decimals, zero and oversized numbers as text-only searches", () => {
    expect(searchAmount("便當")).toBeNull();
    expect(searchAmount("12.5")).toBeNull();
    expect(searchAmount("0")).toBeNull();
    expect(searchAmount("1234567890")).toBeNull();
  });
});

describe("payment method suggested by payment source", () => {
  it("follows the source type so a credit card charge is not stored as cash", () => {
    expect(suggestedPaymentMethod("credit_card")).toBe("credit_card");
    expect(suggestedPaymentMethod("bank_account")).toBe("bank_transfer");
    expect(suggestedPaymentMethod("cash")).toBe("cash");
    expect(suggestedPaymentMethod("e_wallet")).toBe("other");
  });
  it("falls back to cash when no source is chosen", () => {
    expect(suggestedPaymentMethod(undefined)).toBe("cash");
    expect(suggestedPaymentMethod(null)).toBe("cash");
  });
});
