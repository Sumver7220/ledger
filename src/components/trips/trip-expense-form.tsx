"use client";

import { useState } from "react";
import { Button, NativeSelect, SegmentedControl, TextInput, Textarea } from "@mantine/core";
import { Lock, Trash2 } from "lucide-react";
import { CategoryTile } from "@/components/category-tile";
import { ntd, taipeiToday } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { cashPreview, partyName, sharesOf, TRIP_CATEGORIES, TRIP_METHODS, type Trip, type TripCategory, type TripExpense, type TripMethod, type TripParty, type TripSplit } from "@/lib/trip-format";


type Draft = {
  spentOn: string;
  title: string;
  tripCategory: TripCategory;
  method: TripMethod;
  foreignAmount: string;
  twdAmount: string;
  payer: TripParty;
  split: TripSplit;
  paymentSourceId: string;
  merchant: string;
  note: string;
};

/** 付款來源選單：付錢那個人帳本的付款來源。看的人自己付時預設用自己的記帳預設；對方付時多一個「對方的預設」（不送，由後端用對方的記帳預設）。 */
function sourceChoice(trip: Trip, payer: TripParty, viewerDefaultId: string) {
  const options = trip.paymentSourceOptions?.[payer] ?? [];
  const mine = payer === trip.viewerRole;
  const fallback = mine && options.some((item) => item.paymentSourceId === viewerDefaultId) ? viewerDefaultId : mine ? options[0]?.paymentSourceId ?? "" : "";
  const data = [...(mine ? [] : [{ value: "", label: `${partyName(trip, payer)}的預設` }]), ...options.map((item) => ({ value: item.paymentSourceId, label: item.name }))];
  return { data, fallback };
}

function initialDraft(trip: Trip, expense: TripExpense | null, defaultSourceId: string): Draft {
  if (expense) return {
    spentOn: expense.spentOn,
    title: expense.title,
    tripCategory: expense.tripCategory,
    method: expense.method,
    foreignAmount: expense.foreignAmount ?? "",
    twdAmount: expense.method === "cash" ? "" : String(expense.twdAmount),
    payer: expense.payer,
    split: expense.split,
    paymentSourceId: expense.paymentSource && expense.method !== "cash" ? expense.paymentSource.paymentSourceId : sourceChoice(trip, expense.payer, defaultSourceId).fallback,
    merchant: expense.merchant ?? "",
    note: expense.note ?? "",
  };
  const today = taipeiToday();
  const spentOn = today < trip.startDate || today > trip.endDate ? trip.startDate : today;
  // 預設是看的人自己付。
  const payer = trip.viewerRole;
  return { spentOn, title: "", tripCategory: "food", method: "card", foreignAmount: "", twdAmount: "", payer, split: "equal", paymentSourceId: sourceChoice(trip, payer, defaultSourceId).fallback, merchant: "", note: "" };
}

const digits = (text: string) => text.replaceAll(",", "").trim();

/** 記一筆／修改旅行支出。欄位隨付款方式改變；現金即時顯示換算的台幣，付款的人固定是建立者。付款來源列出付錢那個人的。 */
export function TripExpenseForm({ trip, expense, defaultSourceId, onSaved, onCancel, onRecordExchange }: {
  trip: Trip;
  expense: TripExpense | null;
  defaultSourceId: string;
  onSaved: (next: Trip) => void;
  onCancel: () => void;
  onRecordExchange: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => initialDraft(trip, expense, defaultSourceId));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const key = useIdempotencyKey();
  const set = <K extends keyof Draft>(field: K, value: Draft[K]) => setDraft((current) => ({ ...current, [field]: value }));
  const preview = draft.method === "cash" ? cashPreview(trip.exchanges, draft.foreignAmount) : null;
  const noExchange = draft.method === "cash" && trip.exchanges.length === 0;
  const payer: TripParty = draft.method === "cash" ? "owner" : draft.payer;
  const twd = draft.method === "cash" ? preview?.twd ?? null : Number(digits(draft.twdAmount)) || null;
  const shares = twd ? sharesOf(twd, payer, draft.split) : null;
  const foreignLabel = `外幣金額（${trip.currency}）`;
  const sourceMenu = sourceChoice(trip, payer, defaultSourceId);
  const choosePayer = (next: TripParty) => setDraft((current) => ({ ...current, payer: next, paymentSourceId: sourceChoice(trip, next, defaultSourceId).fallback }));

  async function submit() {
    if (!draft.title.trim()) { setError("請填寫項目"); return; }
    const needsForeign = draft.method !== "twd", needsTwd = draft.method !== "cash";
    if (needsForeign && !/^\d+(\.\d{1,2})?$/.test(digits(draft.foreignAmount))) { setError("外幣金額需大於 0，最多兩位小數"); return; }
    if (needsTwd && !/^\d+$/.test(digits(draft.twdAmount))) { setError("台幣金額需為大於 0 的整數元"); return; }
    const body = {
      spentOn: draft.spentOn,
      title: draft.title.trim(),
      tripCategory: draft.tripCategory,
      method: draft.method,
      payer,
      split: draft.split,
      ...(needsForeign ? { foreignAmount: digits(draft.foreignAmount) } : {}),
      ...(needsTwd ? { twdAmount: Number(digits(draft.twdAmount)) } : {}),
      ...(draft.method !== "cash" && draft.paymentSourceId ? { paymentSourceId: draft.paymentSourceId } : {}),
      merchant: draft.merchant.trim() || null,
      ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
    };
    setBusy(true); setError("");
    const url = expense ? `/api/v1/trips/${trip.tripId}/expenses/${expense.expenseId}` : `/api/v1/trips/${trip.tripId}/expenses`;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (expense) headers["if-match"] = `"${expense.version}"`;
    else headers["idempotency-key"] = key.keyFor(JSON.stringify(body));
    const response = await fetch(url, { method: expense ? "PUT" : "POST", headers, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok) { setError(result?.error?.message ?? "儲存失敗，請稍後再試"); return; }
    key.clear();
    onSaved(result as Trip);
  }

  async function remove() {
    if (!expense) return;
    setBusy(true); setError("");
    const response = await fetch(`/api/v1/trips/${trip.tripId}/expenses/${expense.expenseId}`, { method: "DELETE", headers: { "if-match": `"${expense.version}"` } }).catch(() => null);
    setBusy(false);
    const result = await response?.json().catch(() => null);
    if (!response?.ok) { setError(result?.error?.message ?? "刪除失敗，請稍後再試"); return; }
    onSaved(result as Trip);
  }

  const parties = [{ value: "owner", label: trip.owner.name }, { value: "companion", label: trip.companion.name }];

  return <form className="form-stack trip-expense-form" aria-label="旅行支出表單" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <div className="trip-form-row">
      <TextInput className="trip-form-grow" label="項目" value={draft.title} maxLength={120} onChange={(event) => set("title", event.currentTarget.value)} data-autofocus />
      <TextInput type="date" label="日期" value={draft.spentOn} onChange={(event) => set("spentOn", event.currentTarget.value)} />
    </div>
    <TextInput label="商家" placeholder="選填，例如：添好運" value={draft.merchant} maxLength={120} onChange={(event) => set("merchant", event.currentTarget.value)} />

    <div className="trip-category-grid" role="radiogroup" aria-label="分類">
      {TRIP_CATEGORIES.map(({ value, label }) => <button key={value} type="button" role="radio" aria-checked={draft.tripCategory === value} className="trip-category-option" onClick={() => set("tripCategory", value)}>
        <CategoryTile names={[label]} />
        <span>{label}</span>
      </button>)}
    </div>

    <div className="trip-field">
      <span className="trip-field-label" id="trip-method-label">付款方式</span>
      <SegmentedControl fullWidth aria-labelledby="trip-method-label" value={draft.method} data={TRIP_METHODS} onChange={(value) => set("method", value as TripMethod)} />
    </div>

    {draft.method !== "twd" && <div className="trip-field">
      <TextInput label={foreignLabel} inputMode="decimal" value={draft.foreignAmount} onChange={(event) => set("foreignAmount", event.currentTarget.value)} />
      {draft.method === "cash" && !noExchange && preview && <p className="trip-field-hint" role="status">約 {ntd(preview.twd)}（匯率 {preview.rate.toFixed(2)}）</p>}
      {noExchange && <div className="trip-field-hint trip-exchange-needed" role="status">
        <span>請先記下換匯，才能換算現金</span>
        <Button type="button" size="xs" variant="light" color="ledger" onClick={onRecordExchange}>記換匯</Button>
      </div>}
    </div>}
    {draft.method === "card" && <TextInput label="帳單台幣" inputMode="numeric" value={draft.twdAmount} onChange={(event) => set("twdAmount", event.currentTarget.value)} />}
    {draft.method === "twd" && <TextInput label="台幣金額" inputMode="numeric" value={draft.twdAmount} onChange={(event) => set("twdAmount", event.currentTarget.value)} />}

    <div className="trip-field">
      <span className="trip-field-label" id="trip-payer-label">誰付</span>
      {draft.method === "cash"
        ? <p className="trip-fixed-value" aria-labelledby="trip-payer-label" data-fixed="true"><Lock size={16} strokeWidth={1.8} aria-hidden="true" /><strong>{trip.owner.name}</strong><span>· 現金是 {trip.owner.name} 換的</span></p>
        : <SegmentedControl fullWidth aria-labelledby="trip-payer-label" value={draft.payer} data={parties} onChange={(value) => choosePayer(value as TripParty)} />}
    </div>

    <div className="trip-field">
      <span className="trip-field-label" id="trip-split-label">怎麼分</span>
      <SegmentedControl fullWidth aria-labelledby="trip-split-label" value={draft.split}
        data={[{ value: "equal", label: "平分" }, { value: "owner", label: `${trip.owner.name}的` }, { value: "companion", label: `${trip.companion.name}的` }]}
        onChange={(value) => set("split", value as TripSplit)} />
      {shares && <p className="trip-field-hint">{partyName(trip, "owner")} {ntd(shares.owner)} · {partyName(trip, "companion")} {ntd(shares.companion)}</p>}
    </div>

    {draft.method !== "cash" && sourceMenu.data.length > 0 && <NativeSelect label="付款來源" value={draft.paymentSourceId}
      data={sourceMenu.data} onChange={(event) => set("paymentSourceId", event.currentTarget.value)} />}
    <Textarea label="備註" autosize minRows={1} maxLength={500} value={draft.note} onChange={(event) => set("note", event.currentTarget.value)} />

    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="transaction-edit-actions">
      <Button type="submit" loading={busy}>{expense ? "儲存" : "記下"}</Button>
      <Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button>
      {expense && !confirmDelete && <Button type="button" variant="subtle" color="brick" leftSection={<Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />} disabled={busy} onClick={() => setConfirmDelete(true)}>刪除</Button>}
    </div>
    {expense && confirmDelete && <div className="refund-confirm" role="group" aria-label="確認刪除旅行支出">
      <p>兩邊帳本的「{expense.title}」和往來款會一起刪除。</p>
      <div className="transaction-edit-actions">
        <Button type="button" color="brick" loading={busy} onClick={() => void remove()}>確認刪除</Button>
        <Button type="button" variant="default" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</Button>
      </div>
    </div>}
  </form>;
}

/** 記換匯／修改換匯。 */
export function TripExchangeForm({ trip, exchange, onSaved, onCancel }: {
  trip: Trip;
  exchange: Trip["exchanges"][number] | null;
  onSaved: (next: Trip) => void;
  onCancel: () => void;
}) {
  const [exchangedOn, setExchangedOn] = useState(exchange?.exchangedOn ?? (taipeiToday() < trip.startDate ? taipeiToday() : trip.startDate));
  const [twd, setTwd] = useState(exchange ? String(exchange.twdAmount) : "");
  const [amount, setAmount] = useState(exchange?.foreignAmount ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useIdempotencyKey();

  async function send(method: "POST" | "PUT" | "DELETE") {
    const body = { exchangedOn, twdAmount: Number(digits(twd)), foreignAmount: digits(amount) };
    if (method !== "DELETE" && (!/^\d+$/.test(digits(twd)) || !/^\d+(\.\d{1,2})?$/.test(digits(amount)))) { setError("請填寫付出的台幣與換到的外幣"); return; }
    setBusy(true); setError("");
    const url = exchange ? `/api/v1/trips/${trip.tripId}/exchanges/${exchange.exchangeId}` : `/api/v1/trips/${trip.tripId}/exchanges`;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (exchange) headers["if-match"] = `"${exchange.version}"`;
    else headers["idempotency-key"] = key.keyFor(JSON.stringify(body));
    const response = await fetch(url, { method, headers, body: method === "DELETE" ? undefined : JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok) { setError(result?.error?.message ?? "儲存失敗，請稍後再試"); return; }
    key.clear();
    onSaved(result as Trip);
  }

  return <form className="form-stack" aria-label="換匯表單" noValidate onSubmit={(event) => { event.preventDefault(); void send(exchange ? "PUT" : "POST"); }}>
    <TextInput type="date" label="換匯日期" value={exchangedOn} onChange={(event) => setExchangedOn(event.currentTarget.value)} />
    <div className="trip-form-row">
      <TextInput label="付出台幣" inputMode="numeric" value={twd} onChange={(event) => setTwd(event.currentTarget.value)} data-autofocus />
      <TextInput label={`換到外幣（${trip.currency}）`} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.currentTarget.value)} />
    </div>
    <p className="trip-field-hint">換匯不算支出。現金支出會用所有換匯的平均匯率換算成台幣。</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="transaction-edit-actions">
      <Button type="submit" loading={busy}>{exchange ? "儲存" : "記下"}</Button>
      <Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button>
      {exchange && <Button type="button" variant="subtle" color="brick" disabled={busy} onClick={() => void send("DELETE")}>刪除</Button>}
    </div>
  </form>;
}
