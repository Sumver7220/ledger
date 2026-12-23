import { describe, expect, it } from "vitest";
import { analysisHref, parseAnalysisParams, settleForMonthState, type AnalysisState } from "../../src/features/reports/ui/analysis-url";

const parse = (query: string) => parseAnalysisParams(new URLSearchParams(query));
const normalized = (query: string) => analysisHref(parse(query));

describe("分析頁網址：單月去向", () => {
  it("無參數為伺服器本月的單月去向，網址不寫死月份", () => {
    expect(parse("")).toEqual({ mode: "month", month: null, by: "category", sort: "amount", all: false });
    expect(normalized("")).toBe("/analysis");
  });

  it("月份、彙總依據、排序與顯示全部；預設值不寫進網址", () => {
    expect(parse("month=2026-10&by=merchant&sort=increase&all=1")).toEqual({ mode: "month", month: "2026-10", by: "merchant", sort: "increase", all: true });
    expect(normalized("month=2026-10&by=category&sort=amount")).toBe("/analysis?month=2026-10");
    expect(normalized("sort=count&month=2026-10&by=title&all=1")).toBe("/analysis?month=2026-10&by=title&sort=count&all=1");
  });

  it("呈現選項不正確只改回預設，保留合法月份", () => {
    expect(normalized("month=2026-10&by=amount&sort=foo")).toBe("/analysis?month=2026-10");
    expect(normalized("month=2026-10&all=true")).toBe("/analysis?month=2026-10");
    expect(normalized("month=2026-10&by=merchant&by=title")).toBe("/analysis?month=2026-10");
    expect(normalized("month=2026-10&view=foo")).toBe("/analysis?month=2026-10");
    expect(normalized("month=2026-10&view=month&q=x")).toBe("/analysis?month=2026-10");
  });

  it.each(["month=2026-13", "month=2026-1", "month=", "month=abc", "month=2026-10&month=2026-11", "month=2026-00"])("月份不正確（%s）回報 invalid，不換成本月", (query) => {
    expect(parse(query)).toEqual({ mode: "invalid", kind: "month" });
    expect(normalized(query)).toBeNull();
  });

  it("未來月份的增加最多改回金額", () => {
    const state = parse("month=2026-12&sort=increase") as Extract<AnalysisState, { mode: "month" }>;
    expect(settleForMonthState(state, "future").sort).toBe("amount");
    expect(settleForMonthState(state, "current").sort).toBe("increase");
  });
});

describe("分析頁網址：趨勢", () => {
  it("舊的起訖月份連結為趨勢，忽略並清除單月參數", () => {
    expect(parse("fromMonth=2026-09&toMonth=2026-10")).toEqual({ mode: "trend", range: { from: "2026-09", to: "2026-10" } });
    expect(normalized("fromMonth=2026-09&toMonth=2026-10&month=2026-05&by=merchant&all=1&view=trend")).toBe("/analysis?fromMonth=2026-09&toMonth=2026-10");
  });

  it("view=trend 為伺服器預設的近 6 個月", () => {
    expect(parse("view=trend")).toEqual({ mode: "trend", range: null });
    expect(normalized("view=trend&month=2026-10&sort=count")).toBe("/analysis?view=trend");
  });

  it("跨年與剛好 24 個月可用", () => {
    expect(parse("fromMonth=2025-11&toMonth=2026-02").mode).toBe("trend");
    expect(parse("fromMonth=2024-11&toMonth=2026-10").mode).toBe("trend");
  });

  it.each([
    ["顛倒", "fromMonth=2026-10&toMonth=2026-09"],
    ["超過 24 個月", "fromMonth=2024-10&toMonth=2026-10"],
    ["只有起月", "fromMonth=2026-10"],
    ["只有迄月", "toMonth=2026-10&view=trend"],
    ["格式錯誤", "fromMonth=2026-9&toMonth=2026-10"],
    ["重複", "fromMonth=2026-09&fromMonth=2026-08&toMonth=2026-10"],
  ])("期間不正確（%s）回報 invalid", (_label, query) => {
    expect(parse(query)).toEqual({ mode: "invalid", kind: "trend" });
  });
});
