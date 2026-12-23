import { describe, expect, it } from "vitest";
import { sameNameIndexes } from "../../src/features/debts/domain/same-name-index";

describe("sameNameIndexes", () => {
  it("同名對象依建立順序編號", () => {
    const indexes = sameNameIndexes([{ id: "a", name: "小明" }, { id: "b", name: "小華" }, { id: "c", name: "小明" }]);
    expect(Object.fromEntries(indexes)).toEqual({ a: 1, b: 1, c: 2 });
  });
});
