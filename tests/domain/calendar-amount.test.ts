import { describe, expect, it } from "vitest";
import { calendarAmount } from "../../src/shared/ui/format";

describe("calendarAmount", () => {
  it("一萬以下用千分位", () => {
    expect(calendarAmount(320)).toBe("320");
    expect(calendarAmount(9_999)).toBe("9,999");
  });
  it("一萬以上以千為單位取整數，寫成 k", () => {
    expect(calendarAmount(10_000)).toBe("10k");
    expect(calendarAmount(12_300)).toBe("12k");
    expect(calendarAmount(15_000)).toBe("15k");
    expect(calendarAmount(45_600)).toBe("46k");
    expect(calendarAmount(999_499)).toBe("999k");
  });
  it("一百萬以上以百萬為單位取一位小數，寫成 M", () => {
    expect(calendarAmount(999_500)).toBe("1M");
    expect(calendarAmount(1_250_000)).toBe("1.3M");
  });
  it("負數取絕對值，正負號由畫面決定", () => {
    expect(calendarAmount(-50)).toBe("50");
    expect(calendarAmount(-12_300)).toBe("12k");
  });
});
