import { describe, expect, it } from "vitest";
import { channelLabel, formatRecordedAt, parseRecordsChannel } from "../../src/shared/ui/entry-channel";

describe("記帳來源名稱", () => {
  it("每種 channel 都有畫面名稱", () => {
    expect(channelLabel("web")).toBe("網站");
    expect(channelLabel("shortcut")).toBe("iPhone 捷徑");
    expect(channelLabel("fixed_plan")).toBe("固定支出");
    expect(channelLabel("installment_plan")).toBe("分期付款");
    expect(channelLabel("csv")).toBe("帳單匯入");
    expect(channelLabel("data_import")).toBe("資料匯入");
    expect(channelLabel("line")).toBe("LINE");
  });

  it("不認得的值顯示其他來源，不拋錯", () => {
    expect(channelLabel("email")).toBe("其他來源");
    expect(channelLabel("toString")).toBe("其他來源");
  });
});

describe("所有紀錄的記帳來源篩選", () => {
  it("只接受 iPhone 捷徑與網站", () => {
    expect(parseRecordsChannel("shortcut")).toBe("shortcut");
    expect(parseRecordsChannel("web")).toBe("web");
  });

  it("前端不提供的來源或亂碼視為沒有篩選", () => {
    for (const value of ["csv", "fixed_plan", "data_import", "", "SHORTCUT", "x", undefined, ["web"]]) {
      expect(parseRecordsChannel(value)).toBeUndefined();
    }
  });
});

describe("記下時間", () => {
  it("以台北時間顯示，今年不寫年份", () => {
    expect(formatRecordedAt("2026-11-25T02:00:00.000Z", "2026")).toBe("11/25 10:00");
  });

  it("UTC 前一天晚上在台北已是隔天", () => {
    expect(formatRecordedAt("2026-11-24T16:30:00.000Z", "2026")).toBe("11/25 00:30");
  });

  it("跨年以台北判定年份：UTC 12/31 晚上在台北已是新年", () => {
    expect(formatRecordedAt("2025-12-31T16:05:00.000Z", "2026")).toBe("1/1 00:05");
    expect(formatRecordedAt("2025-12-31T15:59:00.000Z", "2026")).toBe("2025/12/31 23:59");
  });

  it("午夜顯示 00 而不是 24", () => {
    expect(formatRecordedAt("2026-03-04T16:00:00.000Z", "2026")).toBe("3/5 00:00");
  });
});
