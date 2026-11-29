"use client";

import { useEffect, useState } from "react";
import { Button, NativeSelect } from "@mantine/core";
import type { Schemas } from "@/contracts";
import { CounterpartyField, useCounterparties } from "@/components/counterparty-field";
import { counterpartyFromValue, type CounterpartyValue } from "@/lib/counterparty-choice";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { TRIP_CATEGORIES, type TripCategory } from "@/lib/trip-format";

type Category = Schemas["Category"];

/** 旅行分類預設對應到同名支出分類，沒有同名時用記帳預設分類（與後端同一規則）。 */
export function defaultMapping(categories: Category[], defaultCategoryId: string | null) {
  const usable = categories.filter((item) => item.kind === "expense" && !item.archived);
  const fallback = usable.find((item) => item.categoryId === defaultCategoryId) ?? usable[0];
  return Object.fromEntries(TRIP_CATEGORIES.map(({ value, label }) => [value, (usable.find((item) => item.name === label) ?? fallback)?.categoryId ?? ""])) as Record<TripCategory, string>;
}

export function useExpenseCategories() {
  const [settings, setSettings] = useState<Schemas["Settings"] | null>(null);
  useEffect(() => {
    let active = true;
    void fetch("/api/v1/settings", { cache: "no-store" }).catch(() => null).then(async (response) => {
      const result = response?.ok ? await response.json() as Schemas["Settings"] : null;
      if (active && result) setSettings(result);
    });
    return () => { active = false; };
  }, []);
  return settings;
}

/** 旅行分類對應：每個旅行分類一列，先選大類，大類有子類別時再選子類別（不選就記在大類）。 */
export function MappingFields({ categories, value, onChange }: { categories: Category[]; value: Record<TripCategory, string>; onChange: (next: Record<TripCategory, string>) => void }) {
  const usable = categories.filter((item) => item.kind === "expense" && !item.archived);
  const groups = usable.filter((item) => !item.parentCategoryId).map((item) => ({ value: item.categoryId, label: item.name }));
  return <div className="trip-mapping" role="group" aria-label="記到你的哪個分類">
    {TRIP_CATEGORIES.map(({ value: tripCategory, label }) => {
      const current = usable.find((item) => item.categoryId === value[tripCategory]);
      const groupId = current ? current.parentCategoryId ?? current.categoryId : "";
      const children = usable.filter((item) => item.parentCategoryId === groupId).map((item) => ({ value: item.categoryId, label: item.name }));
      return <div className="trip-mapping-row" key={tripCategory}>
        <span className="trip-mapping-name">{label}</span>
        <NativeSelect aria-label={`${label}對應的大類`} data={groups} value={groupId}
          onChange={(event) => onChange({ ...value, [tripCategory]: event.currentTarget.value })} />
        {children.length > 0 ? <NativeSelect aria-label={`${label}對應的子類別`} value={current?.parentCategoryId ? current.categoryId : groupId}
          data={[{ value: groupId, label: "不選（記在大類）" }, ...children]}
          onChange={(event) => onChange({ ...value, [tripCategory]: event.currentTarget.value })} /> : <span />}
      </div>;
    })}
  </div>;
}

/** 收到邀請：選自己帳本中代表建立者的對象與分類對應後加入，或婉拒。 */
export function InvitationPanel({ trip, onJoined, onDeclined }: { trip: Pick<Schemas["TripListItem"], "tripId" | "name" | "owner">; onJoined: () => void; onDeclined: () => void }) {
  const { items, failed } = useCounterparties();
  const settings = useExpenseCategories();
  const [counterparty, setCounterparty] = useState<CounterpartyValue>({ text: trip.owner.name, separate: false });
  const [mapping, setMapping] = useState<Record<TripCategory, string> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useIdempotencyKey();
  const shownMapping = mapping ?? (settings ? defaultMapping(settings.categories, settings.defaults.category?.categoryId ?? null) : null);

  async function join() {
    const body = {
      counterparty: counterpartyFromValue(items, counterparty),
      ...(shownMapping ? { categoryMapping: Object.entries(shownMapping).filter(([, id]) => id).map(([tripCategory, categoryId]) => ({ tripCategory, categoryId })) } : {}),
    };
    setBusy(true); setError("");
    const response = await fetch(`/api/v1/trips/${trip.tripId}/membership/accept`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key.keyFor(JSON.stringify(body)) }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
    if (!response.ok) { setError((await response.json().catch(() => null))?.error?.message ?? "加入失敗，請稍後再試"); return; }
    key.clear();
    window.dispatchEvent(new Event("ledger:updated"));
    onJoined();
  }

  async function decline() {
    setBusy(true); setError("");
    const response = await fetch(`/api/v1/trips/${trip.tripId}/membership/decline`, { method: "POST" }).catch(() => null);
    setBusy(false);
    if (!response?.ok) { setError("婉拒失敗，請稍後再試"); return; }
    onDeclined();
  }

  return <div className="form-stack" aria-label="旅行邀請">
    <p className="trip-invite-note">{trip.owner.name}記的支出會把你的那一份記進你的帳本，也會記下你們之間的往來款。之後 {trip.owner.name} 修改或刪除，你的帳本會跟著更新。</p>
    <CounterpartyField items={items} failed={failed} label={`在你的帳本裡，${trip.owner.name} 是`} defaultValue={counterparty} onChange={setCounterparty} />
    {settings && shownMapping && <MappingFields categories={settings.categories} value={shownMapping} onChange={setMapping} />}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="transaction-edit-actions">
      <Button type="button" loading={busy} onClick={() => void join()}>加入</Button>
      <Button type="button" variant="default" disabled={busy} onClick={() => void decline()}>婉拒</Button>
    </div>
  </div>;
}
