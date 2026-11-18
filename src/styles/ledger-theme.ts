import { createTheme, defaultVariantColorsResolver, SegmentedControl } from "@mantine/core";
import { DatePickerInput, MonthPickerInput, type CalendarAriaLabels } from "@mantine/dates";
import { ledger, brick } from "./ledger-colors";
export { ledgerCssVariables } from "./ledger-colors";

// 日期／月份面板的翻頁鈕只有圖示；沒有名稱時螢幕閱讀器只念「按鈕」（WCAG 4.1.2）。
// 在 theme 給全站預設，個別元件仍可傳自己的 ariaLabels 覆蓋。
const calendarAriaLabels: CalendarAriaLabels = {
  previousMonth: "上一個月", nextMonth: "下一個月",
  previousYear: "上一年", nextYear: "下一年",
  previousDecade: "前十年", nextDecade: "後十年",
};

export const ledgerTheme = createTheme({
  primaryColor: "ledger",
  primaryShade: { light: 7, dark: 7 },
  defaultRadius: "sm",
  radius: { xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "24px" },
  // 間距只用 4 8 12 16 24 32 64 這組刻度。
  spacing: { xs: "8px", sm: "12px", md: "16px", lg: "24px", xl: "32px" },
  fontFamily: 'system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "Microsoft JhengHei", sans-serif',
  headings: { fontFamily: 'system-ui, -apple-system, "Segoe UI", "Noto Sans TC", "Microsoft JhengHei", sans-serif', fontWeight: "600" },
  colors: { ledger, brick },
  variantColorResolver(input) {
    const defaults = defaultVariantColorsResolver(input);
    const color = input.color ?? input.theme.primaryColor;
    if (color !== "ledger" && color !== "brick") return defaults;
    const prefix = color === "ledger" ? "primary" : "error";
    const ink = `var(--color-${color === "ledger" ? "primary-strong" : "error"})`;
    const soft = `var(--color-${prefix}-soft)`;
    if (input.variant === "filled") return { background: `var(--color-${prefix}-fill)`, hover: `var(--color-${prefix}-fill-hover)`, color: "var(--color-on-primary)", border: "transparent" };
    if (input.variant === "light") return { background: soft, hover: `color-mix(in srgb, ${soft}, ${ink} 14%)`, color: ink, border: "transparent" };
    if (input.variant === "subtle") return { background: "transparent", hover: soft, color: ink, border: "transparent" };
    if (input.variant === "outline") return { background: "transparent", hover: soft, color: ink, border: ink };
    return defaults;
  },
  components: {
    DatePickerInput: DatePickerInput.extend({ defaultProps: { ariaLabels: calendarAriaLabels } }),
    MonthPickerInput: MonthPickerInput.extend({ defaultProps: { ariaLabels: calendarAriaLabels } }),
    SegmentedControl: SegmentedControl.extend({ styles: {
      root: { background: "var(--color-bg)", borderRadius: "var(--radius-control)" },
      indicator: { background: "var(--color-primary-soft)", boxShadow: "none" },
      label: { color: "var(--color-muted-strong)" },
    } }),
  },
});
