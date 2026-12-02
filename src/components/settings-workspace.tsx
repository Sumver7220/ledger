"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { Button, Modal, Select, TextInput } from "@mantine/core";
import { isNotEmpty } from "@mantine/form";
import type { Schemas } from "@/contracts";
import { paymentMethodHint, paymentMethodOptions, paymentSourceHint } from "@/lib/payment-methods";
import { InvitePanel } from "./invite-panel";
import { PartnerPanel } from "./partner-panel";
import { ShortcutPanel } from "./shortcut-panel";
import { categorySelectData, orderedCategories } from "@/lib/categories";
import { CategoryTile } from "@/components/category-tile";
import { InfoTip } from "@/components/info-tip";
import { ReorderModal, type ReorderItem } from "@/components/reorder-modal";
import type { OrderList } from "@/domain/display-order";

type PaymentSource = Schemas["PaymentSource"];
type Category = Schemas["Category"];
type Settings = Schemas["Settings"];
type Outcome = { ok: true } | { ok: false; message: string };

const CONNECTION_FAILED = "連線失敗，這次沒有存到。請再試一次。";
const sourceTypes: Array<{ value: PaymentSource["sourceType"]; label: string }> = [
  { value: "credit_card", label: "信用卡" }, { value: "cash", label: "現金" }, { value: "bank_account", label: "銀行帳戶" }, { value: "e_wallet", label: "電子支付" }, { value: "other", label: "其他" },
];
const reorderTitles: Record<OrderList, string> = {
  expense_categories: "調整支出分類的順序",
  income_categories: "調整收入分類的順序",
  payment_sources: "調整付款來源的順序",
  payment_methods: "調整付款方式的順序",
};

function ReorderButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button type="button" variant="subtle" color="ledger" className="settings-reorder-button" aria-label={`調整${label}的順序`} onClick={onClick}>調整順序</Button>;
}

const sourceTypeLabel = (type: PaymentSource["sourceType"]) => sourceTypes.find((item) => item.value === type)?.label ?? "其他";

async function send(url: string, method: string, body: object | undefined, version?: number): Promise<Outcome> {
  const response = await fetch(url, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(version === undefined ? {} : { "if-match": String(version) }) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).catch(() => null);
  if (!response) return { ok: false, message: CONNECTION_FAILED };
  if (response.ok) return { ok: true };
  const result = await response.json().catch(() => null);
  return { ok: false, message: result?.error?.message ?? "目前無法儲存，請稍後再試。" };
}

function NameRow({ name, meta, isDefault, archiveText, onRename, onArchive, icon }: {
  icon?: (string | null | undefined)[];
  name: string;
  meta?: string;
  isDefault: boolean;
  archiveText: string;
  onRename: (name: string) => Promise<Outcome>;
  onArchive: () => Promise<Outcome>;
}) {
  const [panel, setPanel] = useState<"rename" | "archive" | null>(null);
  // 名稱先 trim 再檢查，只打空白也算沒填。
  const renameForm = useLedgerForm({ initialValues: { name }, validate: { name: (value) => isNotEmpty("請輸入名稱。")(value.trim()) } });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<Outcome>) {
    setBusy(true);
    setError("");
    const outcome = await action();
    setBusy(false);
    if (outcome.ok) setPanel(null);
    else setError(outcome.message);
  }

  return <article className="settings-row">
    <div className="settings-row-main">
      {icon && <CategoryTile names={icon} size="sm" />}
      <strong>{name}{isDefault && <span className="settings-default">預設</span>}</strong>
      {meta && <small>{meta}</small>}
    </div>
    {panel !== "rename" && <div className="settings-row-actions">
      <Button type="button" variant="subtle" color="gray" aria-label={`改名「${name}」`} onClick={() => { renameForm.setValues({ name }); renameForm.clearErrors(); setError(""); setPanel("rename"); }}>改名</Button>
      <Button type="button" variant="subtle" color="gray" aria-label={`封存「${name}」`} onClick={() => { setError(""); setPanel("archive"); }}>封存</Button>
    </div>}
    {panel === "rename" && <form className="settings-rename" aria-label={`改名「${name}」`} noValidate onSubmit={renameForm.onSubmit((values) => run(() => onRename(values.name.trim())), () => renameForm.getInputNode("name")?.focus())}>
      <TextInput label="新名稱" maxLength={40} withAsterisk key={renameForm.key("name")} {...renameForm.getInputProps("name")} />
      <div className="settings-form-actions">
        <Button type="button" variant="default" onClick={() => setPanel(null)}>取消</Button>
        <Button type="submit" loading={busy}>儲存</Button>
      </div>
    </form>}
    {error && panel === "rename" && <p role="alert" className="form-error settings-row-error">{error}</p>}
    <Modal opened={panel === "archive"} onClose={() => setPanel(null)} title={`封存「${name}」？`}>
      <p className="settings-modal-text">{archiveText}{isDefault ? "它目前是預設值，預設值會一併清除。" : ""}</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="settings-form-actions">
        <Button type="button" variant="default" onClick={() => setPanel(null)}>取消</Button>
        <Button type="button" loading={busy} onClick={() => void run(onArchive)}>確認封存</Button>
      </div>
    </Modal>
  </article>;
}

type ArchivedItem = { id: string; name: string; meta?: string; onRestore: () => Promise<Outcome> };

function ArchivedRow({ item, activeNames }: { item: ArchivedItem; activeNames: string[] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function restore() {
    // 名稱相同會在選單裡分不清，先請使用者把使用中的那個改名。
    if (activeNames.includes(item.name)) { setError(`已經有使用中的「${item.name}」，請先把它改名再恢復。`); return; }
    setBusy(true);
    setError("");
    const outcome = await item.onRestore();
    setBusy(false);
    if (!outcome.ok) setError(outcome.message);
  }

  return <li>
    <div className="settings-archived-line">
      <span>{item.name}{item.meta && <small>{item.meta}</small>}</span>
      <Button type="button" variant="subtle" color="ledger" loading={busy} aria-label={`恢復「${item.name}」`} onClick={() => void restore()}>恢復</Button>
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
  </li>;
}

function ArchivedList({ items, activeNames }: { items: ArchivedItem[]; activeNames: string[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return <div className="settings-archived">
    <Button type="button" variant="subtle" color="gray" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收合已封存" : `已封存 ${items.length} 個`}</Button>
    {open && <><p>歷史紀錄仍保留。恢復後記帳時又可以選。</p><ul>{items.map((item) => <ArchivedRow key={item.id} item={item} activeNames={activeNames} />)}</ul></>}
  </div>;
}

function AddForm({ label, placeholder, extra, onAdd }: {
  label: string;
  placeholder: string;
  extra?: React.ReactNode;
  onAdd: (name: string, form: FormData) => Promise<Outcome>;
}) {
  // 名稱先 trim 再檢查，只打空白也算沒填。旁邊的額外欄位（extra）由呼叫端提供，送出時從 FormData 讀。
  const form = useLedgerForm({ initialValues: { name: "" }, validate: { name: (value) => isNotEmpty("請輸入名稱。")(value.trim()) } });
  const [error, setError] = useState("");

  async function submit(values: typeof form.values, event: React.FormEvent<HTMLFormElement> | undefined) {
    setError("");
    const outcome = await onAdd(values.name.trim(), new FormData(event!.currentTarget));
    if (outcome.ok) form.reset();
    else setError(outcome.message);
  }

  return <form className="settings-add" aria-label={label} noValidate onSubmit={form.onSubmit(submit, () => form.getInputNode("name")?.focus())}>
    <TextInput label={label} maxLength={40} withAsterisk placeholder={placeholder} key={form.key("name")} {...form.getInputProps("name")} />
    {extra}
    <Button type="submit" variant="light" color="ledger" loading={form.submitting}>新增</Button>
    {error && <p role="alert" className="form-error settings-add-error">{error}</p>}
  </form>;
}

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
      <Button type="submit" variant="light" color="ledger" loading={form.submitting}>儲存預設值</Button>
    </div>
  </form>;
}

export function SettingsWorkspace({ appVersion }: { appVersion: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const latestLoad = useRef(0);

  const refresh = useCallback(async () => {
    const load = ++latestLoad.current;
    const response = await fetch("/api/v1/settings", { cache: "no-store" }).catch(() => null);
    const result = response?.ok ? await response.json().catch(() => null) as Settings | null : null;
    if (load !== latestLoad.current) return;
    if (!result) { setLoadFailed(true); return; }
    setLoadFailed(false);
    setSettings(result);
  }, []);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  // 不論成功或失敗都重新讀取：失敗常常是資料已被其他入口更新，舊版本再送一次也不會過。
  const mutate = useCallback(async (run: () => Promise<Outcome>) => {
    const outcome = await run();
    await refresh();
    if (outcome.ok) window.dispatchEvent(new Event("ledger:settings-updated"));
    return outcome;
  }, [refresh]);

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

  const [reordering, setReordering] = useState<OrderList | null>(null);
  const saveOrder = (list: OrderList, ids: string[]) => mutate(() => send("/api/v1/settings/order", "PUT", { list, ids }));

  function reorderItems(list: OrderList): ReorderItem[] {
    if (!settings) return [];
    if (list === "payment_methods") return paymentMethodOptions(settings.paymentMethodOrder).map((item) => ({ id: item.value, label: item.label }));
    if (list === "payment_sources") return settings.paymentSources.filter((item) => !item.archived).map((item) => ({ id: item.paymentSourceId, label: item.name }));
    const kind = list === "expense_categories" ? "expense" : "income";
    const active = orderedCategories(settings.categories.filter((item) => item.kind === kind), (item) => !item.archived).map(({ category }) => category);
    const tile = (item: Category, parent?: Category) => <CategoryTile names={[item.name, parent?.name]} kind={kind} size="sm" />;
    return active.filter((item) => !item.parentCategoryId).map((parent) => ({
      id: parent.categoryId, label: parent.name, leading: tile(parent),
      children: active.filter((child) => child.parentCategoryId === parent.categoryId).map((child) => ({ id: child.categoryId, label: child.name, leading: tile(child, parent) })),
    }));
  }

  const categoryGroup = (kind: Category["kind"], label: string, placeholder: string) => {
    const all = settings?.categories ?? [];
    const items = all.filter((item) => item.kind === kind);
    const active = orderedCategories(items, (item) => !item.archived);
    const activeParents = items.filter((item) => !item.archived && !item.parentCategoryId);
    const archived = orderedCategories(items, (item) => item.archived);
    const childCount = (categoryId: string) => items.filter((item) => !item.archived && item.parentCategoryId === categoryId).length;
    return <div className="settings-group">
      <div className="settings-group-title"><h3>{label}分類</h3>{active.length > 1 && <ReorderButton label={`${label}分類`} onClick={() => setReordering(kind === "expense" ? "expense_categories" : "income_categories")} />}</div>
      <div className="settings-list">{active.map(({ category: item, label: path }) => {
        const children = item.parentCategoryId ? 0 : childCount(item.categoryId);
        return <div key={item.categoryId} className={item.parentCategoryId ? "settings-subcategory" : undefined}>
          <NameRow
            icon={[item.name, item.parentCategoryId ? path.split(" › ")[0] : null]}
            name={item.name}
            meta={item.parentCategoryId ? `${path.split(" › ")[0]} 的子類別` : undefined}
            isDefault={settings?.defaults.category?.categoryId === item.categoryId}
            archiveText={`記帳時不會再出現這個分類${children ? `，底下 ${children} 個子類別也會一起封存` : ""}，過去的紀錄仍會顯示它。之後可以在「已封存」裡恢復。`}
            onRename={(name) => mutate(() => send(`/api/v1/categories/${item.categoryId}`, "PATCH", { name }, item.version))}
            onArchive={() => mutate(() => send(`/api/v1/categories/${item.categoryId}/archive`, "POST", undefined, item.version))}
          />
        </div>;
      })}</div>
      <ArchivedList
        activeNames={active.map(({ label: path }) => path)}
        items={archived.map(({ category: item, label: path }) => ({ id: item.categoryId, name: path, onRestore: () => mutate(() => send(`/api/v1/categories/${item.categoryId}/restore`, "POST", undefined, item.version)) }))}
      />
      <AddForm
        label={`新增${label}分類`} placeholder={placeholder}
        extra={activeParents.length > 0 && <Select name="parentCategoryId" label="放在" defaultValue="__top__" allowDeselect={false} data={[{ value: "__top__", label: "不放在大類下" }, ...activeParents.map((item) => ({ value: item.categoryId, label: `「${item.name}」底下` }))]} />}
        onAdd={(name, form) => {
          const chosenParent = String(form.get("parentCategoryId") ?? "__top__");
          const parentCategoryId = chosenParent === "__top__" ? null : chosenParent;
          // 同一層不能重名；不同大類底下可以各有一個「其他」。
          const sibling = items.some((item) => !item.archived && item.name === name && (item.parentCategoryId ?? null) === parentCategoryId);
          return sibling ? Promise.resolve({ ok: false, message: `已經有「${name}」了。` }) : mutate(() => send("/api/v1/categories", "POST", { name, kind, ...(parentCategoryId ? { parentCategoryId } : {}) }));
        }}
      />
    </div>;
  };

  return <main id="main-content" tabIndex={-1} className="page-wrap settings-page">
    <div className="page-heading"><div><h1>設定</h1><InfoTip label="設定說明">管理記帳的預設值、分類與付款來源。封存不會改動過去的紀錄。</InfoTip></div></div>
    {loadFailed && <div className="notice-banner" role="alert"><p>目前無法載入設定。{settings ? "下面是上次載入的內容。" : ""}</p><Button type="button" variant="default" onClick={() => void refresh()}>重新載入</Button></div>}
    {!settings && !loadFailed && <p role="status" className="settings-loading">載入設定中…</p>}

    {settings && <>
      <section className="panel settings-panel" aria-label="記帳預設值">
        <div className="settings-panel-title"><h2>記帳預設值</h2><InfoTip label="記帳預設值說明">記一筆時會先帶入這些，當下還是可以改。</InfoTip></div>
        
        <DefaultsForm key={settings.ledgerVersion} settings={settings} onSaved={refresh} />
      </section>

      <section className="panel settings-panel" aria-label="分類">
        <h2>分類</h2>
        <div className="settings-groups">
          {categoryGroup("expense", "支出", "例如：餐飲")}
          {categoryGroup("income", "收入", "例如：薪資")}
        </div>
      </section>

      <section className="panel settings-panel" aria-label="付款來源">
        <div className="settings-title-row"><h2>付款來源</h2>{settings.paymentSources.filter((item) => !item.archived).length > 1 && <ReorderButton label="付款來源" onClick={() => setReordering("payment_sources")} />}</div>
        <p className="settings-help">哪張卡或哪個帳戶，例如「玉山信用卡」。不需要輸入期初餘額。帳單對帳只能上傳到信用卡類型。</p>
        {settings.paymentSources.some((item) => !item.archived)
          ? <div className="settings-list">{settings.paymentSources.filter((item) => !item.archived).map((item) => <NameRow
            key={item.paymentSourceId} name={item.name} meta={sourceTypeLabel(item.sourceType)}
            isDefault={settings.defaults.paymentSource?.paymentSourceId === item.paymentSourceId}
            archiveText="記帳時不會再出現這個付款來源，過去的紀錄仍會顯示它。之後可以在「已封存」裡恢復。"
            onRename={(name) => mutate(() => send(`/api/v1/payment-sources/${item.paymentSourceId}`, "PATCH", { name }, item.version))}
            onArchive={() => mutate(() => send(`/api/v1/payment-sources/${item.paymentSourceId}`, "PATCH", { archive: true }, item.version))}
          />)}</div>
          : <p className="settings-help">還沒有付款來源。新增現金、信用卡或電子支付。</p>}
        <ArchivedList
          activeNames={settings.paymentSources.filter((item) => !item.archived).map((item) => item.name)}
          items={settings.paymentSources.filter((item) => item.archived).map((item) => ({ id: item.paymentSourceId, name: item.name, meta: sourceTypeLabel(item.sourceType), onRestore: () => mutate(() => send(`/api/v1/payment-sources/${item.paymentSourceId}`, "PATCH", { archive: false }, item.version)) }))}
        />
        <AddForm
          label="新增付款來源" placeholder="例如：主要信用卡"
          extra={<Select name="sourceType" label="類型" defaultValue="credit_card" allowDeselect={false} data={sourceTypes} />}
          onAdd={(name, form) => (settings.paymentSources.some((item) => !item.archived && item.name === name) ? Promise.resolve({ ok: false, message: `已經有「${name}」了。` }) : mutate(() => send("/api/v1/payment-sources", "POST", { name, sourceType: String(form.get("sourceType")) })))}
        />
      </section>

      <section className="panel settings-panel" aria-label="付款方式">
        <div className="settings-title-row"><h2>付款方式</h2><ReorderButton label="付款方式" onClick={() => setReordering("payment_methods")} /></div>
        <p className="settings-help">怎麼付：現金、刷卡、轉帳等，固定這五種。記帳時會依付款來源自動帶入，也可以手動改。</p>
        <ol className="settings-method-order">{paymentMethodOptions(settings.paymentMethodOrder).map((item) => <li key={item.value}>{item.label}</li>)}</ol>
      </section>

      <section className="panel settings-panel" aria-label="資料">
        <h2>資料</h2>
        <p className="settings-help">備份檔包含整本帳本，請放在安全的地方。還原會取代目前所有資料，匯入前會先預覽。</p>
        <div className="settings-data-actions">
          <Button type="button" variant="light" color="ledger" onClick={() => void exportBackup()} loading={exporting}>匯出完整備份</Button>
          <Link className="settings-data-link" href="/settings/import?kind=full_backup">從完整備份還原</Link>
          <Link className="settings-data-link" href="/settings/import?kind=prototype">原型資料接續</Link>
        </div>
        {exportError && <p role="alert" className="form-error">{exportError}</p>}
      </section>
    </>}

    {reordering && <ReorderModal
      title={reorderTitles[reordering]}
      hint={reordering.endsWith("_categories") ? "按住左邊的把手上下拖曳。子類別只會在自己的大類底下移動，大類移動時子類別會跟著走。" : undefined}
      items={reorderItems(reordering)}
      onSave={(ids) => saveOrder(reordering, ids)}
      onClose={() => setReordering(null)}
    />}

    <ShortcutPanel />
    <PartnerPanel />
    <InvitePanel />

    <section className="panel settings-panel settings-about" aria-label="關於">
      <p>日常記帳 版本 {appVersion}</p>
      <Link className="settings-data-link" href="/settings/changelog">更新內容</Link>
    </section>
  </main>;
}
