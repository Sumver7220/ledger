import type { CSSVariablesResolver, MantineColorsTuple } from "@mantine/core";

export const ledger: MantineColorsTuple = ["#eef2ef", "#dce5de", "#c6d5ca", "#adc3b4", "#94b19f", "#7a9b88", "#638572", "#4d705f", "#3b5a4b", "#2c4439"];
export const brick: MantineColorsTuple = ["#fbf2f0", "#f1ddd8", "#e8c3ba", "#dba497", "#cc8676", "#bb6d5d", "#ab5e50", "#9c5145", "#86453b", "#6e3830"];

// Mantine 與自製元件共用語意色；配色與明暗模式是獨立選擇。
// 收支仍有名稱與正負號，不以任何配色保證個人的色覺辨識結果。
const light = {
  bg: "#e6e9e4", paper: "#f4f5f1", ink: "#1d2520", "muted-strong": "#47524b", muted: "#535e57",
  line: "#d6dbd4", "line-strong": "#cbd1c9", control: "#737e76",
  primary: ledger[7], "primary-strong": ledger[8], "primary-soft": ledger[1], focus: ledger[8],
  "primary-fill": ledger[7], "primary-fill-hover": ledger[8], "on-primary": "#ffffff",
  income: "#1f5f9e", expense: "#a5481a",
  clay: "#7a4c35", warn: "#a87860", "warn-soft": "#ecdfd6", error: brick[7], "error-soft": "#f6e8e4",
  "error-fill": brick[7], "error-fill-hover": brick[8],
  "notice-ink": "#6b3d22", "notice-soft": "#f1e8dc", "notice-line": "#dcc3a6",
  "chart-muted": "#8a948e", selection: "#c9d6cc", scrim: "rgb(20 28 24 / 32%)",
};
const dark: typeof light = {
  bg: "#121614", paper: "#1a1f1c", ink: "#e3e8e4", "muted-strong": "#b1bab4", muted: "#98a29c",
  line: "#2a312d", "line-strong": "#36403a", control: "#76817a",
  primary: "#8db6a0", "primary-strong": "#a3c9b4", "primary-soft": "#253229", focus: "#a3c9b4",
  "primary-fill": ledger[7], "primary-fill-hover": "#587d6a", "on-primary": "#ffffff",
  income: "#8ab8ec", expense: "#e89a6c",
  clay: "#dba184", warn: "#b98468", "warn-soft": "#2e2420", error: "#e8907f", "error-soft": "#33201d",
  "error-fill": brick[7], "error-fill-hover": brick[8],
  "notice-ink": "#e8bf9c", "notice-soft": "#2c241d", "notice-line": "#5a4532",
  "chart-muted": "#6b7670", selection: "#2f4237", scrim: "rgb(0 0 0 / 55%)",
};

// 降飽和的灰藍配暖米色紙面（參考常見的 navy + cream 配色），避免純白配鈷藍的刺眼感。
const blue: MantineColorsTuple = ["#f0f4f9", "#e1e9f3", "#c8d5e6", "#a9bfd8", "#8ba7c9", "#6d8fb8", "#5578a3", "#41658f", "#345379", "#284262"];
const berry: MantineColorsTuple = ["#fff4f6", "#fce8eb", "#f8cdd5", "#f2aebc", "#e88b9e", "#d96a80", "#bf5064", "#a13c43", "#863039", "#6b252e"];

const blueLight: typeof light = {
  bg: "#e9e4d9", paper: "#f4f0e7", ink: "#1c2636", "muted-strong": "#434c5a", muted: "#535c68",
  line: "#dbd4c6", "line-strong": "#cdc5b4", control: "#7d7565",
  primary: blue[7], "primary-strong": blue[8], "primary-soft": blue[1], focus: blue[8],
  "primary-fill": blue[7], "primary-fill-hover": blue[8], "on-primary": "#ffffff",
  income: "#1f5f9e", expense: "#a54712",
  clay: "#7a4c35", warn: "#a87860", "warn-soft": "#ecdfd6", error: berry[7], "error-soft": berry[1],
  "error-fill": berry[7], "error-fill-hover": berry[8],
  "notice-ink": "#6b3d22", "notice-soft": "#f1e8dc", "notice-line": "#dcc3a6",
  "chart-muted": "#8a8578", selection: "#c8d5e6", scrim: "rgb(28 24 16 / 32%)",
};
const blueDark: typeof light = {
  bg: "#11161e", paper: "#182029", ink: "#dce3ec", "muted-strong": "#b6c2d1", muted: "#9dabbc",
  line: "#29353f", "line-strong": "#3a4857", control: "#76879e",
  primary: "#93b0d6", "primary-strong": "#a9c1e0", "primary-soft": "#233246", focus: "#a9c1e0",
  "primary-fill": blue[7], "primary-fill-hover": blue[8], "on-primary": "#ffffff",
  income: "#8ab8ec", expense: "#e8a06c",
  clay: "#dba184", warn: "#b98468", "warn-soft": "#2e2420", error: "#ec9aa6", "error-soft": "#35222b",
  "error-fill": berry[7], "error-fill-hover": berry[8],
  "notice-ink": "#e8bf9c", "notice-soft": "#2c241d", "notice-line": "#5a4532",
  "chart-muted": "#8494ac", selection: "#2c405c", scrim: "rgb(0 0 0 / 55%)",
};

// 對比測試直接讀這份色票（tests/styles），改色時自動檢查必要配對。
export const ledgerPalettes = { sage: { light, dark }, blue: { light: blueLight, dark: blueDark } } as const;

// Attribute-based CSS switches instantly, including before hydration and inside
// Mantine portals. Both palettes live here; pages keep using --color-* roles.
const paletteDeclarations = (colors: typeof light, scheme: "light" | "dark") =>
  Object.entries(colors).map(([name, value]) => `--ledger-${scheme}-${name}:${value};`).join("");
const rampDeclarations = (colors: MantineColorsTuple, name: string) =>
  colors.map((value, index) => `--ledger-${name}-${index}:${value};`).join("");
export const ledgerPaletteCss = `:root{--ledger-swatch-sage:${ledger[7]};--ledger-swatch-blue:${blue[7]};}
:root[data-ledger-palette="blue"]{${paletteDeclarations(blueLight, "light")}${paletteDeclarations(blueDark, "dark")}${rampDeclarations(blue, "ramp")}${rampDeclarations(berry, "error-ramp")}}`;

const cssColors = (colors: typeof light, scheme: "light" | "dark") => Object.fromEntries(
  Object.entries(colors).map(([name, value]) => [`--color-${name}`, `var(--ledger-${scheme}-${name}, ${value})`]),
);
export const ledgerCssVariables: CSSVariablesResolver = () => ({
  variables: Object.fromEntries([
    ...ledger.map((value, index) => [`--mantine-color-ledger-${index}`, `var(--ledger-ramp-${index}, ${value})`]),
    ...brick.map((value, index) => [`--mantine-color-brick-${index}`, `var(--ledger-error-ramp-${index}, ${value})`]),
  ]),
  light: cssColors(light, "light"), dark: cssColors(dark, "dark"),
});

