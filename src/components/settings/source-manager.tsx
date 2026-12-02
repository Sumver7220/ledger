"use client";

import { useState } from "react";
import { Banknote, CreditCard, Landmark, Plus, Smartphone, Wallet, type LucideIcon } from "lucide-react";
import { Button, Select } from "@mantine/core";
import { ReorderModal } from "@/components/reorder-modal";
import { send, useSettings, type PaymentSource } from "./settings-data";
import { SectionIcon, SettingsFrame, SettingsLoadError } from "./settings-frame";
import { AddSheet, ArchivedList, ItemSheet } from "./settings-parts";

const SOURCE_TYPES: Array<{ value: PaymentSource["sourceType"]; label: string; icon: LucideIcon }> = [
  { value: "credit_card", label: "信用卡", icon: CreditCard },
  { value: "cash", label: "現金", icon: Banknote },
  { value: "bank_account", label: "銀行帳戶", icon: Landmark },
  { value: "e_wallet", label: "電子支付", icon: Smartphone },
  { value: "other", label: "其他", icon: Wallet },
];
const typeOf = (type: PaymentSource["sourceType"]) => SOURCE_TYPES.find((item) => item.value === type) ?? SOURCE_TYPES[4];

export function SourceManager() {
  const { settings, loadFailed, refresh, mutate, saveDefaults } = useSettings();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [reordering, setReordering] = useState(false);

  const sources = settings?.paymentSources ?? [];
  const active = sources.filter((item) => !item.archived);
  const isDefault = (item: PaymentSource) => settings?.defaults.paymentSource?.paymentSourceId === item.paymentSourceId;
  const tile = (item: PaymentSource) => <SectionIcon icon={typeOf(item.sourceType).icon} tone="primary" />;
  const edited = editing ? sources.find((item) => item.paymentSourceId === editing) : undefined;

  return <SettingsFrame section="payment-sources" title="付款來源" description="哪張卡或哪個帳戶，例如「玉山信用卡」。不需要輸入期初餘額。" actions={settings && <>
    {active.length > 1 && <Button type="button" variant="default" aria-label="調整付款來源的順序" onClick={() => setReordering(true)}>調整順序</Button>}
    <Button type="button" color="ledger" leftSection={<Plus size={16} strokeWidth={2.2} aria-hidden="true" />} aria-label="新增付款來源" onClick={() => setAdding(true)}>新增</Button>
  </>}>
    {loadFailed && <SettingsLoadError hasData={!!settings} onRetry={() => void refresh()} />}
    {!settings && !loadFailed && <p role="status" className="settings-loading">載入設定中…</p>}
    {settings && <section className="panel settings-panel manage-panel" aria-label="付款來源">
      {active.length === 0
        ? <p className="settings-help">還沒有付款來源。新增現金、信用卡或電子支付。</p>
        : <ul className="manage-list">{active.map((item) => <li key={item.paymentSourceId} className="manage-item"><div className="manage-row">
          <button type="button" className="manage-row-main" aria-label={`編輯「${item.name}」`} onClick={() => setEditing(item.paymentSourceId)}>
            {tile(item)}
            <span className="manage-row-name">{item.name}{isDefault(item) && <span className="settings-default">預設</span>}</span>
            <span className="manage-row-meta">{typeOf(item.sourceType).label}</span>
          </button>
        </div></li>)}</ul>}
      <p className="settings-help">帳單對帳只能上傳到信用卡類型。</p>
      <ArchivedList
        activeNames={active.map((item) => item.name)}
        items={sources.filter((item) => item.archived).map((item) => ({ id: item.paymentSourceId, name: item.name, meta: typeOf(item.sourceType).label, onRestore: () => mutate(() => send(`/api/v1/payment-sources/${item.paymentSourceId}`, "PATCH", { archive: false }, item.version)) }))}
      />
    </section>}

    {edited && <ItemSheet
      name={edited.name}
      leading={tile(edited)}
      meta={typeOf(edited.sourceType).label}
      isDefault={isDefault(edited)}
      onRename={(name) => (active.some((item) => item.paymentSourceId !== edited.paymentSourceId && item.name === name)
        ? Promise.resolve({ ok: false, message: `已經有「${name}」了。` })
        : mutate(() => send(`/api/v1/payment-sources/${edited.paymentSourceId}`, "PATCH", { name }, edited.version)))}
      setDefault={{ label: "設為記帳預設付款來源", run: () => saveDefaults({ defaultPaymentSourceId: edited.paymentSourceId }) }}
      archiveText="記帳時不會再出現這個付款來源，過去的紀錄仍會顯示它。之後可以在「已封存」裡恢復。"
      onArchive={() => mutate(() => send(`/api/v1/payment-sources/${edited.paymentSourceId}`, "PATCH", { archive: true }, edited.version))}
      onClose={() => setEditing(null)}
    />}

    {adding && <AddSheet
      title="新增付款來源"
      placeholder="例如：主要信用卡"
      extra={<Select name="sourceType" label="類型" defaultValue="credit_card" allowDeselect={false} comboboxProps={{ withinPortal: false }} data={SOURCE_TYPES.map(({ value, label }) => ({ value, label }))} />}
      onAdd={(name, form) => (active.some((item) => item.name === name)
        ? Promise.resolve({ ok: false, message: `已經有「${name}」了。` })
        : mutate(() => send("/api/v1/payment-sources", "POST", { name, sourceType: String(form.get("sourceType")) })))}
      onClose={() => setAdding(false)}
    />}

    {reordering && <ReorderModal
      title="調整付款來源的順序"
      items={active.map((item) => ({ id: item.paymentSourceId, label: item.name, leading: tile(item) }))}
      onSave={(ids) => mutate(() => send("/api/v1/settings/order", "PUT", { list: "payment_sources", ids }))}
      onClose={() => setReordering(false)}
    />}
  </SettingsFrame>;
}
