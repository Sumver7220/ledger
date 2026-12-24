"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Schemas } from "@/contracts";
import { api, failureText, type ApiOptions } from "@/shared/ui/api";

export type Settings = Schemas["Settings"];
export type Category = Schemas["Category"];
export type PaymentSource = Schemas["PaymentSource"];
export type Outcome = { ok: true } | { ok: false; message: string };

export async function send(path: string, method: ApiOptions["method"], body: object | undefined, version?: number): Promise<Outcome> {
  const result = await api(path, { method, body, version });
  return result.ok ? { ok: true } : { ok: false, message: failureText(result, "目前無法儲存，請稍後再試。") };
}

/** 設定各子頁共用：讀取設定、失敗狀態，以及「改完一律重新讀取」的寫入包裝。 */
export function useSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const latestLoad = useRef(0);

  const refresh = useCallback(async () => {
    const load = ++latestLoad.current;
    const result = await api<Settings>("/api/v1/settings");
    if (load !== latestLoad.current) return;
    if (!result.ok || !result.data) { setLoadFailed(true); return; }
    setLoadFailed(false);
    setSettings(result.data);
  }, []);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  // 不論成功或失敗都重新讀取：失敗常常是資料已被其他入口更新，舊版本再送一次也不會過。
  const mutate = useCallback(async (run: () => Promise<Outcome>) => {
    const outcome = await run();
    await refresh();
    if (outcome.ok) window.dispatchEvent(new Event("ledger:settings-updated"));
    return outcome;
  }, [refresh]);

  /** 只改其中一項預設值，其他兩項照舊。 */
  const saveDefaults = useCallback((change: { defaultCategoryId?: string | null; defaultPaymentSourceId?: string | null }) => {
    if (!settings) return Promise.resolve<Outcome>({ ok: false, message: "設定還沒載入。" });
    return mutate(() => send("/api/v1/ledger/defaults", "PUT", {
      defaultCategoryId: settings.defaults.category?.categoryId ?? null,
      defaultPaymentMethod: settings.defaults.paymentMethod ?? null,
      defaultPaymentSourceId: settings.defaults.paymentSource?.paymentSourceId ?? null,
      ...change,
    }, settings.ledgerVersion));
  }, [mutate, settings]);

  return { settings, loadFailed, refresh, mutate, saveDefaults };
}
