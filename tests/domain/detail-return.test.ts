import { describe, expect, it } from "vitest";
import { defaultReturnTarget, detailHref, parseAnalysisReturn, parseReturnTarget, returnTargetLabel } from "../../src/shared/ui/detail-return";

const DEBT = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("明細返回目標驗證", () => {
  it("接受允許的頁面並保留查詢字串", () => {
    expect(parseReturnTarget("/records")).toBe("/records");
    expect(parseReturnTarget("/records?month=all&q=%E5%8D%88%E9%A4%90")).toBe("/records?month=all&q=%E5%8D%88%E9%A4%90");
    expect(parseReturnTarget("/records?view=calendar&month=2026-08&from=2026-08-01&to=2026-08-31")).toBe("/records?view=calendar&month=2026-08&from=2026-08-01&to=2026-08-31");
    expect(parseReturnTarget("/overview?month=2026-10")).toBe("/overview?month=2026-10");
    expect(parseReturnTarget("/balances?side=receivable")).toBe("/balances?side=receivable");
    expect(parseReturnTarget(`/balances/${DEBT}`)).toBe(`/balances/${DEBT}`);
    expect(parseReturnTarget("/scheduled")).toBe("/scheduled");
    expect(parseReturnTarget("/reconcile?batch=abc")).toBe("/reconcile?batch=abc");
  });

  it("去掉 hash，只回傳路徑與查詢", () => {
    expect(parseReturnTarget("/records?q=a#top")).toBe("/records?q=a");
  });

  it.each([
    ["外部網址", "https://evil.example/records"],
    ["協定相對網址", "//evil.example/records"],
    ["javascript:", "javascript:alert(1)"],
    ["反斜線", "/\\evil.example"],
    ["反斜線在路徑中", "/records\\..\\..\\evil"],
    ["換行", "/records\n"],
    ["Tab", "/rec\tords"],
    ["NUL", "/records\u0000"],
    ["相對路徑", "records"],
    ["空字串", ""],
    ["明細本身", "/records/abc"],
    ["明細本身（UUID）", `/records/${DEBT}`],
    ["API", "/api/v1/records"],
    ["前綴混淆", "/recordsx"],
    ["前綴混淆（斜線）", "/records/"],
    ["前綴混淆（總覽）", "/overview-evil"],
    ["編碼過的路徑", "/%72ecords"],
    ["編碼過的斜線", "/%2F%2Fevil.example"],
    ["往來款不存在的子頁", "/balances/new"],
    ["往來款多一層", `/balances/${DEBT}/edit`],
    ["未允許的頁面", "/settings"],
    ["分析頁", "/analysis"],
    ["過長", `/records?q=${"a".repeat(2001)}`],
  ])("拒絕%s", (_label, raw) => {
    expect(parseReturnTarget(raw)).toBeNull();
  });

  it("非字串一律拒絕", () => {
    expect(parseReturnTarget(undefined)).toBeNull();
    expect(parseReturnTarget(["/records"])).toBeNull();
    expect(parseReturnTarget(null)).toBeNull();
  });
});

describe("返回連結的頁名", () => {
  it("依主導覽名稱", () => {
    expect(returnTargetLabel("/records?month=all")).toBe("所有紀錄");
    expect(returnTargetLabel("/overview?month=2026-10")).toBe("本月總覽");
    expect(returnTargetLabel("/balances")).toBe("往來款");
    expect(returnTargetLabel(`/balances/${DEBT}`)).toBe("往來款");
    expect(returnTargetLabel("/scheduled")).toBe("固定與分期");
    expect(returnTargetLabel("/reconcile?batch=abc")).toBe("帳單對帳");
  });
});

describe("沒有返回目標時的預設", () => {
  it("回交易所在月份", () => {
    expect(defaultReturnTarget("2025-12-31")).toBe("/records?month=2025-12");
  });
  it("交易還沒載入或日期不正確時回所有紀錄", () => {
    expect(defaultReturnTarget(undefined)).toBe("/records");
    expect(defaultReturnTarget("2025-13-01")).toBe("/records");
  });
});

describe("進入明細的網址", () => {
  it("用 URLSearchParams 編碼，特殊字元與巢狀 from/to 可完整往返", () => {
    const from = `/records?${new URLSearchParams({ from: "2026-08-01", to: "2026-08-31", q: "A&B +100% 午餐" })}`;
    const href = detailHref("t1", from);
    expect(href.startsWith("/records/t1?from=")).toBe(true);
    const back = new URL(href, "https://x.invalid").searchParams.get("from");
    expect(back).toBe(from);
    const inner = new URL(back!, "https://x.invalid").searchParams;
    expect(inner.get("q")).toBe("A&B +100% 午餐");
    expect(inner.get("from")).toBe("2026-08-01");
    expect(inner.get("to")).toBe("2026-08-31");
    expect(parseReturnTarget(back)).toBe(back);
  });

  it("修改入口另帶 edit=1；不合法的出發頁不帶 from", () => {
    expect(detailHref("t1", "/records?month=all", { edit: true })).toBe("/records/t1?edit=1&from=%2Frecords%3Fmonth%3Dall");
    expect(detailHref("t1", "https://evil.example")).toBe("/records/t1");
    expect(detailHref("t1", null)).toBe("/records/t1");
  });
});

describe("返回分析（N01 returnTo）", () => {
  it("只接受 /analysis，保留白名單參數與順序", () => {
    expect(parseAnalysisReturn("/analysis")).toBe("/analysis");
    expect(parseAnalysisReturn("/analysis?month=2026-10&sort=increase")).toBe("/analysis?month=2026-10&sort=increase");
    expect(parseAnalysisReturn("/analysis?month=2026-11&by=merchant&all=1")).toBe("/analysis?month=2026-11&by=merchant&all=1");
    expect(parseAnalysisReturn("/analysis?fromMonth=2026-09&toMonth=2026-10")).toBe("/analysis?fromMonth=2026-09&toMonth=2026-10");
    expect(parseAnalysisReturn("/analysis?view=trend")).toBe("/analysis?view=trend");
  });

  it("丟掉白名單外的參數與 hash，不夾帶巢狀返回目標", () => {
    expect(parseAnalysisReturn("/analysis?month=2026-10&returnTo=%2Frecords&from=x#top")).toBe("/analysis?month=2026-10");
    expect(parseAnalysisReturn("/analysis?next=https%3A%2F%2Fevil.example")).toBe("/analysis");
  });

  it.each([
    ["外部網址", "https://example.com/analysis"],
    ["協定相對網址", "//example.com/analysis"],
    ["其他頁面", "/records?month=2026-11"],
    ["含反斜線", "/analysis\evil"],
    ["反斜線前綴", "/\example.com/analysis"],
    ["控制字元", "/analysis?month=2026-10\n"],
    ["前綴混淆", "/analysisx"],
    ["子路徑", "/analysis/month"],
    ["結尾斜線", "/analysis/"],
    ["編碼過的路徑", "/%61nalysis"],
    ["javascript:", "javascript:alert(1)"],
    ["相對路徑", "analysis"],
    ["過長", `/analysis?month=${"1".repeat(2001)}`],
  ])("拒絕%s", (_label, raw) => {
    expect(parseAnalysisReturn(raw)).toBeNull();
  });

  it("非字串一律拒絕；明細的 from 仍不接受分析頁", () => {
    expect(parseAnalysisReturn(undefined)).toBeNull();
    expect(parseAnalysisReturn(["/analysis"])).toBeNull();
    expect(parseReturnTarget("/analysis?month=2026-10")).toBeNull();
  });
});
