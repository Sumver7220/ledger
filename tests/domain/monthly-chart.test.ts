import { describe, expect, it } from "vitest";
import { monthlyChartScale, monthlyChartTickLabel } from "../../src/features/reports/ui/monthly-chart";

describe("monthly chart signed values", () => {
  it("keeps signed axis labels readable across amount sizes", () => {
    expect(monthlyChartTickLabel(0)).toBe("0");
    expect(monthlyChartTickLabel(-500)).toBe("−500");
    expect(monthlyChartTickLabel(25000)).toBe("2.5 萬");
    expect(monthlyChartTickLabel(-1250000000)).toBe("−12.5 億");
  });
  it("places negative expense below the shared zero axis", () => {
    const scale = monthlyChartScale([52000, 1770, -500]);
    const bar = scale.bar(-500);
    expect(parseFloat(bar.height)).toBeGreaterThan(0);
    expect(parseFloat(bar.bottom)).toBe(scale.position(0));
    expect(bar.transform).toBe("translateY(100%)");
    expect(scale.minimum).toBeLessThan(0);
    expect(scale.ticks).toContain(0);
  });
  it("draws positive values upward from zero", () => {
    const scale = monthlyChartScale([120, -30]);
    expect(parseFloat(scale.bar(120).bottom)).toBe(scale.position(0));
    expect(parseFloat(scale.bar(120).height)).toBeGreaterThan(0);
  });
  it("keeps an all-refund month visible without a fake positive series", () => {
    const scale = monthlyChartScale([-500, 0]);
    expect(scale.maximum).toBe(0);
    expect(scale.position(0)).toBe(100);
    expect(parseFloat(scale.bar(-500).height)).toBeGreaterThan(0);
  });
  it("keeps empty and zero values finite and invisible", () => {
    for (const values of [[], [0, 0]]) {
      const scale = monthlyChartScale(values);
      expect(Number.isFinite(scale.position(0))).toBe(true);
      expect(scale.bar(0)).toEqual({ bottom: "0%", height: "0%", minHeight: 0 });
    }
  });
});
