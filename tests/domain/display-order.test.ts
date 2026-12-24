import { describe, expect, it } from "vitest";
import { isCompleteOrder, nextSortOrder, orderedPaymentMethods, PAYMENT_METHODS } from "../../src/shared/domain/display-order";

describe("orderedPaymentMethods", () => {
  it("uses the default order when nothing was saved", () => {
    expect(orderedPaymentMethods([])).toEqual([...PAYMENT_METHODS]);
  });

  it("keeps the saved order and appends any method it is missing", () => {
    expect(orderedPaymentMethods(["line_pay", "cash"])).toEqual(["line_pay", "cash", "credit_card", "bank_transfer", "other"]);
  });

  it("drops unknown and repeated values", () => {
    expect(orderedPaymentMethods(["other", "bitcoin", "other", "cash"])).toEqual(["other", "cash", "credit_card", "line_pay", "bank_transfer"]);
  });
});

describe("isCompleteOrder", () => {
  it("accepts every current item exactly once in any order", () => {
    expect(isCompleteOrder(["a", "b", "c"], ["c", "a", "b"])).toBe(true);
  });

  it("rejects a list that misses, repeats or adds an item", () => {
    expect(isCompleteOrder(["a", "b", "c"], ["a", "b"])).toBe(false);
    expect(isCompleteOrder(["a", "b", "c"], ["a", "b", "b"])).toBe(false);
    expect(isCompleteOrder(["a", "b"], ["a", "b", "x"])).toBe(false);
    expect(isCompleteOrder(["a", "b", "c"], ["a", "b", "x"])).toBe(false);
  });
});

describe("nextSortOrder", () => {
  it("puts a new item after the last one", () => {
    expect(nextSortOrder([])).toBe(0);
    expect(nextSortOrder([0, 4, 2])).toBe(5);
  });
});
