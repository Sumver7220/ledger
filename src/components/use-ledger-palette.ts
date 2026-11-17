"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_LEDGER_PALETTE, LEDGER_PALETTE_ATTRIBUTE, LEDGER_PALETTE_KEY, parseLedgerPalette, type LedgerPalette } from "@/lib/ledger-palette";

const CHANGE_EVENT = "ledger:palette-changed";

function getSnapshot(): LedgerPalette {
  return parseLedgerPalette(document.documentElement.getAttribute(LEDGER_PALETTE_ATTRIBUTE));
}

function getServerSnapshot(): LedgerPalette {
  return DEFAULT_LEDGER_PALETTE;
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== LEDGER_PALETTE_KEY && event.key !== null) return;
    // Session storage events must not override this local preference.
    try { if (event.storageArea && event.storageArea !== window.localStorage) return; } catch { return; }
    document.documentElement.setAttribute(LEDGER_PALETTE_ATTRIBUTE, parseLedgerPalette(event.newValue));
    onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function setPalette(palette: LedgerPalette) {
  document.documentElement.setAttribute(LEDGER_PALETTE_ATTRIBUTE, palette);
  try { window.localStorage.setItem(LEDGER_PALETTE_KEY, palette); } catch { /* Still usable for this page when storage is blocked. */ }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useLedgerPalette() {
  return { palette: useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot), setPalette };
}
