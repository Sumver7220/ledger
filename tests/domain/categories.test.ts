import { describe, expect, it } from "vitest";
import { categoryPath, categorySelectData } from "../../src/shared/ui/categories";
import type { Schemas } from "../../src/contracts";

const category = (categoryId: string, name: string, parentCategoryId: string | null = null, archived = false): Schemas["Category"] =>
  ({ categoryId, name, kind: "expense", parentCategoryId, archived, archivedAt: null, version: 1 });

describe("categoryPath", () => {
  it("子類別寫成「大類 › 子類別」", () => {
    expect(categoryPath({ name: "早餐", parentName: "餐飲" })).toBe("餐飲 › 早餐");
  });
  it("大類只寫自己的名稱", () => {
    expect(categoryPath({ name: "餐飲" })).toBe("餐飲");
    expect(categoryPath({ name: "餐飲", parentName: null })).toBe("餐飲");
  });
});

describe("categorySelectData", () => {
  const all = [
    category("food", "餐飲"),
    category("transport", "交通"),
    category("lunch", "午餐", "food"),
    category("breakfast", "早餐", "food"),
    category("mrt", "捷運", "transport"),
  ];

  it("每個大類後面緊接它的子類別", () => {
    expect(categorySelectData(all).map((option) => option.label)).toEqual(["餐飲", "餐飲 › 午餐", "餐飲 › 早餐", "交通", "交通 › 捷運"]);
  });

  it("大類被篩掉時，子類別仍以完整路徑排在最後", () => {
    const options = categorySelectData(all, (item) => item.categoryId !== "transport");
    expect(options.map((option) => option.label)).toEqual(["餐飲", "餐飲 › 午餐", "餐飲 › 早餐", "交通 › 捷運"]);
  });

  it("可以在標籤後面加註記", () => {
    const options = categorySelectData([category("food", "餐飲", null, true)], undefined, (item) => (item.archived ? "（已封存）" : ""));
    expect(options).toEqual([{ value: "food", label: "餐飲（已封存）" }]);
  });
});
