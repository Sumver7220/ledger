"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button, Select } from "@mantine/core";
import { ReorderModal } from "@/components/reorder-modal";
import { InvitePanel } from "@/components/invite-panel";
import { PartnerPanel } from "@/components/partner-panel";
import { ShortcutPanel } from "@/components/shortcut-panel";
import { categorySelectData } from "@/lib/categories";
import { paymentMethodHint, paymentMethodOptions, paymentSourceHint } from "@/lib/payment-methods";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { send, useSettings, type Settings } from "./settings-data";
import { SettingsFrame, SettingsLoadError, type SettingsSectionKey } from "./settings-frame";

function DefaultsForm({ settings, onSaved }: { settings: Settings; onSaved: () => Promise<void> }) {
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  // 沒有驗證規則（三項都可以不預設）；改了任何一項就把「已儲存」收起來。
  const form = useLedgerForm({
    initialValues: {
      categoryId: settings.defaults.category?.categoryId ?? null as string | null,
      method: settings.defaults.paymentMethod ?? null as string | null,
      sourceId: settings.defaults.paymentSource?.paymentSourceId ?? null as string | null,
    },
    onValuesChange: () => setSaved(false),
  });

  async function submit(values: typeof form.values) {
    setError("");
    setSaved(false);
    const outcome = await send("/api/v1/ledger/defaults", "PUT", { defaultCategoryId: values.categoryId, defaultPaymentMethod: values.method, defaultPaymentSourceId: values.sourceId }, settings.ledgerVersion);
    if (!outcome.ok) { setError(outcome.message); await onSaved(); return; }
    setSaved(true);
    await onSaved();
  }

  return <form className="settings-defaults" aria-label="記帳預設值" onSubmit={form.onSubmit(submit)}>
    <div className="settings-defaults-fields">
      <Select label="支出分類" clearable clearButtonProps={{ "aria-label": "清除預設支出分類", "aria-hidden": false, tabIndex: 0, className: "settings-clear-button" }} allowDeselect={false} placeholder="不預設" key={form.key("categoryId")} {...form.getInputProps("categoryId")} data={categorySelectData(settings.categories, (item) => item.kind === "expense" && !item.archived)} />
      <Select label="付款方式" description={paymentMethodHint} clearable clearButtonProps={{ "aria-label": "清除預設付款方式", "aria-hidden": false, tabIndex: 0, className: "settings-clear-button" }} allowDeselect={false} placeholder="不預設" key={form.key("method")} {...form.getInputProps("method")} data={paymentMethodOptions(settings.paymentMethodOrder)} />
      <Select label="付款來源" description={paymentSourceHint} clearable clearButtonProps={{ "aria-label": "清除預設付款來源", "aria-hidden": false, tabIndex: 0, className: "settings-clear-button" }} allowDeselect={false} placeholder="不預設" key={form.key("sourceId")} {...form.getInputProps("sourceId")} data={settings.paymentSources.filter((item) => !item.archived).map((item) => ({ value: item.paymentSourceId, label: item.name }))} />
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="settings-defaults-actions">
      {saved && <span role="status" className="settings-saved">已儲存，下次記帳會帶入。</span>}
      <Button type="submit" color="ledger" loading={form.submitting}>儲存預設值</Button>
    </div>
  </form>;
}

export function DefaultsSection() {
  const { settings, loadFailed, refresh } = useSettings();
  return <SettingsFrame section="defaults" title="記帳預設值" description="記一筆時會先帶入這些，當下還是可以改。">
    {loadFailed && <SettingsLoadError hasData={!!settings} onRetry={() => void refresh()} />}
    {!settings && !loadFailed && <p role="status" className="settings-loading">載入設定中…</p>}
    {settings && <section className="panel settings-panel" aria-label="記帳預設值">
      <DefaultsForm key={settings.ledgerVersion} settings={settings} onSaved={refresh} />
    </section>}
  </SettingsFrame>;
}

export function MethodOrderSection() {
  const { settings, loadFailed, refresh, mutate } = useSettings();
  const [reordering, setReordering] = useState(false);
  const methods = paymentMethodOptions(settings?.paymentMethodOrder);
  return <SettingsFrame section="payment-methods" title="付款方式" description="怎麼付：現金、刷卡、轉帳等，固定這五種。記帳時會依付款來源自動帶入，也可以手動改。" actions={settings && <Button type="button" variant="default" aria-label="調整付款方式的順序" onClick={() => setReordering(true)}>調整順序</Button>}>
    {loadFailed && <SettingsLoadError hasData={!!settings} onRetry={() => void refresh()} />}
    {settings && <section className="panel settings-panel" aria-label="付款方式">
      <ol className="settings-method-list">{methods.map((item) => <li key={item.value}>{item.label}</li>)}</ol>
    </section>}
    {reordering && <ReorderModal
      title="調整付款方式的順序"
      items={methods.map((item) => ({ id: item.value, label: item.label }))}
      onSave={(ids) => mutate(() => send("/api/v1/settings/order", "PUT", { list: "payment_methods", ids }))}
      onClose={() => setReordering(false)}
    />}
  </SettingsFrame>;
}

export function DataSection() {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  async function exportBackup() {
    setExporting(true);
    setExportError("");
    try {
      const response = await fetch("/api/v1/backup", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      const fileName = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "personal-ledger-backup.json";
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportError("目前無法匯出備份，請稍後再試。");
    } finally {
      setExporting(false);
    }
  }

  return <SettingsFrame section="data" title="資料與備份" description="備份檔包含整本帳本，請放在安全的地方。還原會取代目前所有資料，匯入前會先預覽。">
    <section className="panel settings-panel" aria-label="資料">
      <div className="settings-data-actions">
        <Button type="button" variant="light" color="ledger" onClick={() => void exportBackup()} loading={exporting}>匯出完整備份</Button>
        <Link className="settings-data-link" href="/settings/import?kind=full_backup">從完整備份還原</Link>
        <Link className="settings-data-link" href="/settings/import?kind=prototype">原型資料接續</Link>
      </div>
      {exportError && <p role="alert" className="form-error">{exportError}</p>}
    </section>
  </SettingsFrame>;
}

/** 捷徑、互相查看、邀請：原本的面板各自一頁；面板自己的標題和頁首重複，由 CSS 收起。 */
const PANELS: Record<"shortcut" | "partner" | "invite", { title: string; panel: ReactNode }> = {
  shortcut: { title: "iPhone 捷徑", panel: <ShortcutPanel /> },
  partner: { title: "互相查看", panel: <PartnerPanel /> },
  invite: { title: "邀請註冊", panel: <InvitePanel /> },
};

export function PanelSection({ section }: { section: Extract<SettingsSectionKey, keyof typeof PANELS> }) {
  const { title, panel } = PANELS[section];
  return <SettingsFrame section={section} title={title}><div className="settings-solo">{panel}</div></SettingsFrame>;
}
