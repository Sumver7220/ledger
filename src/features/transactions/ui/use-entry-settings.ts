"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Schemas } from "@/contracts";
import { api } from "@/shared/ui/api";

export type EntrySettings = Schemas["Settings"];

/**
 * 記帳表單用的分類、付款來源與預設值。由版面持有：進站就先載好，表單關掉後也留著，打開時不用等（NV-F24）。
 * 設定頁改過之後會發出 ledger:settings-updated，這裡重新載入；重新載入失敗時沿用手上的內容。
 */
export function useEntrySettings(enabled: boolean) {
  const [state, setState] = useState<{ settings: EntrySettings | null; failed: boolean }>({ settings: null, failed: false });
  // 只採用最後一次請求的結果，較慢的舊回應不會蓋掉新的。
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const request = ++latest.current;
    const result = await api<EntrySettings>("/api/v1/settings");
    if (request !== latest.current) return;
    const settings = result.ok ? result.data : null;
    setState((current) => settings ? { settings, failed: false } : { ...current, failed: !current.settings });
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => void reload();
    refresh();
    window.addEventListener("ledger:settings-updated", refresh);
    return () => window.removeEventListener("ledger:settings-updated", refresh);
  }, [enabled, reload]);
  return { ...state, reload };
}
