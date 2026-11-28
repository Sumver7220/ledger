"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button, Modal, NativeSelect, TextInput } from "@mantine/core";
import { Plane } from "lucide-react";
import type { Schemas } from "@/contracts";
import { LedgerEmpty } from "@/components/ledger-empty";
import { CounterpartyField, useCounterparties } from "@/components/counterparty-field";
import { counterpartyFromValue, emptyCounterparty, type CounterpartyValue } from "@/lib/counterparty-choice";
import { ntd, taipeiToday } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { CURRENCIES, monthDay } from "@/lib/trip-format";
import { InvitationPanel } from "./invitation-panel";

type TripList = Schemas["TripList"];
type TripListItem = Schemas["TripListItem"];

function TripCard({ trip }: { trip: TripListItem }) {
  const status = trip.settledOn ? `已結清 ${monthDay(trip.settledOn)}`
    : trip.viewerRole === "companion" ? `${trip.owner.name} 記帳`
    : trip.companion.membership === "joined" ? `和 ${trip.companion.name}`
    : trip.companion.membership === "invited" ? `等待 ${trip.companion.name} 回覆` : `和 ${trip.companion.name}`;
  return <Link className="panel trip-card" href={`/trips/${trip.tripId}`}>
    <span className="trip-card-icon" aria-hidden="true"><Plane size={20} strokeWidth={1.8} /></span>
    <span className="trip-card-main">
      <strong>{trip.name}</strong>
      <small>{monthDay(trip.startDate)} – {monthDay(trip.endDate)} · {trip.currency} · {status}</small>
    </span>
    <span className="trip-card-total">{ntd(trip.totalTwd)}</span>
  </Link>;
}

function CreateTripForm({ onCreated, onCancel }: { onCreated: (tripId: string) => void; onCancel: () => void }) {
  const { items, failed } = useCounterparties();
  const today = taipeiToday();
  const [name, setName] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [currency, setCurrency] = useState("HKD");
  const [companion, setCompanion] = useState<CounterpartyValue>(emptyCounterparty());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useIdempotencyKey();

  async function submit() {
    if (!name.trim() || !companion.text.trim()) { setError("請填寫名稱與同行的人"); return; }
    if (endDate < startDate) { setError("結束日期不可早於開始日期"); return; }
    const body = { name: name.trim(), startDate, endDate, currency, companion: counterpartyFromValue(items, companion) };
    setBusy(true); setError("");
    const response = await fetch("/api/v1/trips", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key.keyFor(JSON.stringify(body)) }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok) { setError(result?.error?.message ?? "建立失敗，請稍後再試"); return; }
    key.clear();
    onCreated(result.tripId);
  }

  return <form className="form-stack" aria-label="建立旅行" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <TextInput label="名稱" placeholder="例如：香港" value={name} maxLength={60} onChange={(event) => setName(event.currentTarget.value)} data-autofocus />
    <div className="trip-form-row">
      <TextInput type="date" label="開始日期" value={startDate} onChange={(event) => setStartDate(event.currentTarget.value)} />
      <TextInput type="date" label="結束日期" value={endDate} onChange={(event) => setEndDate(event.currentTarget.value)} />
    </div>
    <NativeSelect label="外幣" data={CURRENCIES} value={currency} onChange={(event) => setCurrency(event.currentTarget.value)} />
    <CounterpartyField items={items} failed={failed} label="同行" placeholder="一起去的人" onChange={setCompanion} />
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="transaction-edit-actions">
      <Button type="submit" loading={busy}>建立</Button>
      <Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button>
    </div>
  </form>;
}

export function TripsWorkspace() {
  const router = useRouter();
  const [list, setList] = useState<TripList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [invitation, setInvitation] = useState<TripListItem | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/v1/trips", { cache: "no-store" }).catch(() => null);
    if (!response?.ok) { setLoadFailed(true); return; }
    setLoadFailed(false);
    setList(await response.json());
  }, []);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  return <main id="main-content" tabIndex={-1} className="page-wrap trips-page">
    <div className="page-heading">
      <div><h1>旅行</h1><p>一起出遊的花費，記一次兩邊都有</p></div>
      <Button type="button" onClick={() => setCreating(true)}>建立旅行</Button>
    </div>
    {loadFailed && <div className="notice-banner" role="alert"><p>目前無法載入旅行。</p><Button type="button" variant="default" onClick={() => void refresh()}>重新載入</Button></div>}
    {list && list.invitations.length > 0 && <section className="card-stack" aria-label="收到的邀請">
      {list.invitations.map((item) => <div className="panel trip-invite-card" key={item.tripId}>
        <p><strong>{item.owner.name}</strong> 邀請你加入「{item.name}」<small>{monthDay(item.startDate)} – {monthDay(item.endDate)} · 已記 {ntd(item.totalTwd)}</small></p>
        <Button type="button" variant="light" color="ledger" aria-label={`查看邀請 ${item.name}`} onClick={() => setInvitation(item)}>查看邀請</Button>
      </div>)}
    </section>}
    <section className="panel trips-list page-fill" aria-label="我的旅行">
      {!list && !loadFailed && <p role="status">載入旅行中…</p>}
      {list && list.trips.length === 0 && <LedgerEmpty order={3} title="還沒有旅行" description="建立一趟旅行，記下的支出會分好兩人的那一份。" />}
      {list && list.trips.length > 0 && <div className="trip-card-list">{list.trips.map((trip) => <TripCard key={trip.tripId} trip={trip} />)}</div>}
    </section>
    <Modal opened={creating} onClose={() => setCreating(false)} title="建立旅行">
      {creating && <CreateTripForm onCancel={() => setCreating(false)} onCreated={(tripId) => { setCreating(false); router.push(`/trips/${tripId}`); }} />}
    </Modal>
    <Modal opened={!!invitation} onClose={() => setInvitation(null)} title={invitation ? `加入「${invitation.name}」` : ""}>
      {invitation && <InvitationPanel trip={invitation}
        onJoined={() => { const id = invitation.tripId; setInvitation(null); router.push(`/trips/${id}`); }}
        onDeclined={() => { setInvitation(null); void refresh(); }} />}
    </Modal>
  </main>;
}
