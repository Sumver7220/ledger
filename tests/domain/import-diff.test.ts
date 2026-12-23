import { describe, expect, it } from "vitest";
import { importDifferences } from "../../src/features/data-transfer/domain/import-diff";

describe("importDifferences", () => {
  it("筆數與金額都相同時沒有差異", () => {
    expect(importDifferences({ transactionCount: 2, transactionTotal: 300 }, { transactionCount: 2, transactionTotal: 300 })).toEqual([]);
  });

  it("金額不同時回報差異", () => {
    expect(importDifferences({ transactionCount: 2, transactionTotal: 300 }, { transactionCount: 2, transactionTotal: 200 })).toHaveLength(1);
  });

  it("筆數不同時回報差異", () => {
    expect(importDifferences({ transactionCount: 2, transactionTotal: 300 }, { transactionCount: 1, transactionTotal: 300 })).toHaveLength(1);
  });
});
