import { describe, expect, it } from "vitest";
import { counterpartyFromValue, matchCounterparty } from "../../src/features/debts/ui/counterparty-choice";
import type { Schemas } from "../../src/contracts";

const person = (counterpartyId: string, name: string, sameNameIndex = 1): Schemas["Counterparty"] =>
  ({ counterpartyId, name, sameNameIndex, receivableRemaining: 0, payableRemaining: 0, createdAt: "2026-11-01T00:00:00Z" });

const people = [person("a", "小明"), person("b", "小明", 2), person("c", "小華")];

describe("matchCounterparty", () => {
  it("輸入和顯示名稱完全相同時找到那個人（前後空白不算）", () => {
    expect(matchCounterparty(people, " 小華 ")?.counterpartyId).toBe("c");
  });
  it("同名的人用「（第 N 位）」區分", () => {
    expect(matchCounterparty(people, "小明（第 2 位）")?.counterpartyId).toBe("b");
    expect(matchCounterparty(people, "小明")?.counterpartyId).toBe("a");
  });
  it("只有部分相同不算", () => {
    expect(matchCounterparty(people, "小")).toBeUndefined();
  });
});

describe("counterpartyFromValue", () => {
  it("符合現有的人就記到那個人", () => {
    expect(counterpartyFromValue(people, { text: "小華", separate: false })).toEqual({ counterpartyId: "c" });
  });
  it("選了「是另一位同名的人」時用對方的名字建立新的人，不帶「（第 N 位）」", () => {
    expect(counterpartyFromValue(people, { text: "小明（第 2 位）", separate: true })).toEqual({ newName: "小明" });
  });
  it("沒有符合的人就用輸入的名字建立新的人（去掉前後空白）", () => {
    expect(counterpartyFromValue(people, { text: "  阿德 ", separate: false })).toEqual({ newName: "阿德" });
  });
  it("讀不到現有對象（清單是空的）時一律新增", () => {
    expect(counterpartyFromValue([], { text: "小明", separate: false })).toEqual({ newName: "小明" });
  });
});
