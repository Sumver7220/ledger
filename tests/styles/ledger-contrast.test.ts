import { describe, expect, it } from "vitest";
import { ledgerPalettes } from "../../src/styles/ledger-colors";

// A4（F04／F05）：四種配色 × 明暗的必要配對。比值不四捨五入，避免 2.99 被當成 3。
// 只檢查單色 hex 的 token；半透明與 color-mix 的實際畫面由瀏覽器量測負責。
function luminance(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [value >> 16, (value >> 8) & 255, value & 255].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const TEXT = 4.5;
const NON_TEXT = 3;

const pairs: Array<[foreground: string, background: string, minimum: number, role: string]> = [
  ["control", "paper", NON_TEXT, "輸入框邊界"],
  ["control", "bg", NON_TEXT, "背景上的輸入框邊界"],
  ["focus", "paper", NON_TEXT, "焦點外框"],
  ["focus", "bg", NON_TEXT, "背景上的焦點外框"],
  ["on-primary", "primary-fill", NON_TEXT, "儲存通知上的焦點外框"],
  ["on-primary", "primary-fill", TEXT, "主按鈕文字"],
  ["on-primary", "error-fill", TEXT, "危險按鈕文字"],
  ["on-primary", "error-fill-hover", TEXT, "危險按鈕 hover 文字"],
  ["error", "paper", TEXT, "錯誤文字與 subtle 危險按鈕"],
  ["error", "bg", TEXT, "背景上的錯誤文字（選單 hover）"],
  ["error", "error-soft", TEXT, "subtle 危險按鈕 hover"],
];

const cases = Object.entries(ledgerPalettes).flatMap(([palette, schemes]) =>
  Object.entries(schemes).flatMap(([scheme, colors]) =>
    pairs.map(([fg, bg, minimum, role]) => ({ name: `${palette}/${scheme} ${role}（${fg}／${bg}）`, fg: (colors as Record<string, string>)[fg], bg: (colors as Record<string, string>)[bg], minimum })),
  ),
);

describe("帳本色票的必要對比", () => {
  it.each(cases)("$name", ({ fg, bg, minimum }) => {
    expect(fg).toMatch(/^#[0-9a-f]{6}$/i);
    expect(bg).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(minimum);
  });

  it("焦點 token 與各配色的 primary-strong 一致", () => {
    for (const schemes of Object.values(ledgerPalettes)) {
      for (const colors of Object.values(schemes)) expect(colors.focus).toBe(colors["primary-strong"]);
    }
  });
});
