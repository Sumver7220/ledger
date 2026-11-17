export const LEDGER_PALETTE_KEY = "ledger-palette";
export const LEDGER_PALETTE_ATTRIBUTE = "data-ledger-palette";
export const DEFAULT_LEDGER_PALETTE = "sage";
export type LedgerPalette = "sage" | "blue";

export function parseLedgerPalette(value: string | null): LedgerPalette {
  return value === "blue" ? "blue" : DEFAULT_LEDGER_PALETTE;
}

// Runs in the head before the first paint. Storage may be unavailable in private
// or restricted browsers; the existing sage theme remains the safe default.
export const ledgerPaletteScript = `try{document.documentElement.setAttribute(${JSON.stringify(LEDGER_PALETTE_ATTRIBUTE)},localStorage.getItem(${JSON.stringify(LEDGER_PALETTE_KEY)})==="blue"?"blue":"sage")}catch{}`;
