"use client";

import { useState, type ReactNode } from "react";
import { Archive, Plus, Star } from "lucide-react";
import { Button, Drawer, Modal, TextInput } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/lib/use-ledger-form";
import type { Outcome } from "./settings-data";

/** 手機從底部滑出，桌面置中；兩者都是有標題的 dialog。 */
export function ResponsiveSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const compact = useMediaQuery("(max-width: 640px)", false, { getInitialValueInEffect: false });
  return compact
    ? <Drawer opened onClose={onClose} title={title} position="bottom" size="auto" radius="16px 16px 0 0" classNames={{ body: "settings-sheet-body" }} styles={{ content: { width: "100%", height: "auto", maxHeight: "90dvh", flex: "0 0 auto" } }}>{children}</Drawer>
    : <Modal opened onClose={onClose} title={title} centered radius={16} classNames={{ body: "settings-sheet-body" }}>{children}</Modal>;
}

const nameRule = { name: (value: string) => isNotEmpty("請輸入名稱。")(value.trim()) };

/** 只有一個名稱欄位的表單：改名、新增子類別都用它。 */
function NameForm({ formLabel, fieldLabel, initial = "", submitLabel, placeholder, extra, onSubmit }: {
  formLabel: string;
  fieldLabel: string;
  initial?: string;
  submitLabel: string;
  placeholder?: string;
  extra?: ReactNode;
  onSubmit: (name: string, form: FormData) => Promise<Outcome>;
}) {
  const form = useLedgerForm({ initialValues: { name: initial }, validate: nameRule });
  const [error, setError] = useState("");
  async function submit(values: typeof form.values, event: React.FormEvent<HTMLFormElement> | undefined) {
    setError("");
    const outcome = await onSubmit(values.name.trim(), new FormData(event!.currentTarget));
    if (!outcome.ok) setError(outcome.message);
  }
  return <form className="settings-name-form" aria-label={formLabel} noValidate onSubmit={form.onSubmit(submit, () => form.getInputNode("name")?.focus())}>
    <div className="settings-name-fields">
      <TextInput label={fieldLabel} maxLength={40} withAsterisk placeholder={placeholder} key={form.key("name")} {...form.getInputProps("name")} />
      {extra}
    </div>
    <Button type="submit" color="ledger" loading={form.submitting}>{submitLabel}</Button>
    {error && <p role="alert" className="form-error settings-name-error">{error}</p>}
  </form>;
}

/** 新增分類或付款來源：放在面板裡，成功後關閉。 */
export function AddSheet({ title, placeholder, extra, onAdd, onClose }: {
  title: string;
  placeholder: string;
  extra?: ReactNode;
  onAdd: (name: string, form: FormData) => Promise<Outcome>;
  onClose: () => void;
}) {
  return <ResponsiveSheet title={title} onClose={onClose}>
    <NameForm formLabel={title} fieldLabel={title} submitLabel="新增" placeholder={placeholder} extra={extra} onSubmit={async (name, form) => {
      const outcome = await onAdd(name, form);
      if (outcome.ok) onClose();
      return outcome;
    }} />
  </ResponsiveSheet>;
}

/** 單一分類或付款來源的所有動作：改名、（大類）新增子類別、設為預設、封存。 */
export function ItemSheet({ name, leading, meta, onRename, addChild, setDefault, isDefault, archiveText, onArchive, onClose }: {
  name: string;
  leading?: ReactNode;
  meta: string;
  onRename: (name: string) => Promise<Outcome>;
  addChild?: (name: string) => Promise<Outcome>;
  setDefault?: { label: string; run: () => Promise<Outcome> };
  isDefault: boolean;
  archiveText: string;
  onArchive: () => Promise<Outcome>;
  onClose: () => void;
}) {
  const [panel, setPanel] = useState<"actions" | "child" | "archive">("actions");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<Outcome>, closeAfter: boolean) {
    setBusy(true);
    setError("");
    const outcome = await action();
    setBusy(false);
    if (!outcome.ok) { setError(outcome.message); return; }
    if (closeAfter) onClose();
    else setPanel("actions");
  }

  return <ResponsiveSheet title={name} onClose={onClose}>
    <div className="settings-sheet-head">{leading}<span>{meta}{isDefault ? "・記帳預設值" : ""}</span></div>
    {panel === "archive" ? <div className="settings-sheet-confirm">
      <p className="settings-modal-text">{archiveText}{isDefault ? "它目前是預設值，預設值會一併清除。" : ""}</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="settings-form-actions">
        <Button type="button" variant="default" onClick={() => { setError(""); setPanel("actions"); }}>取消</Button>
        <Button type="button" variant="default" loading={busy} onClick={() => void run(onArchive, true)}>確認封存</Button>
      </div>
    </div> : <>
      <NameForm key={name} formLabel={`改名「${name}」`} fieldLabel="新名稱" initial={name} submitLabel="儲存" onSubmit={async (next) => {
        if (next === name) { onClose(); return { ok: true }; }
        const outcome = await onRename(next);
        if (outcome.ok) onClose();
        return outcome;
      }} />
      {panel === "child" && addChild && <NameForm formLabel={`在「${name}」底下新增子類別`} fieldLabel="子類別名稱" submitLabel="新增" placeholder="例如：早餐" onSubmit={async (child) => {
        const outcome = await addChild(child);
        if (outcome.ok) onClose();
        return outcome;
      }} />}
      <div className="settings-sheet-actions">
        {addChild && panel !== "child" && <button type="button" className="settings-sheet-action" onClick={() => setPanel("child")}><Plus size={18} strokeWidth={2} aria-hidden="true" />在「{name}」底下新增子類別</button>}
        {setDefault && !isDefault && <button type="button" className="settings-sheet-action" disabled={busy} onClick={() => void run(setDefault.run, true)}><Star size={18} strokeWidth={2} aria-hidden="true" />{setDefault.label}</button>}
        <button type="button" className="settings-sheet-action" aria-label={`封存「${name}」`} onClick={() => { setError(""); setPanel("archive"); }}><Archive size={18} strokeWidth={2} aria-hidden="true" />封存</button>
      </div>
      {error && <p role="alert" className="form-error">{error}</p>}
    </>}
  </ResponsiveSheet>;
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

export function ArchivedList({ items, activeNames }: { items: ArchivedItem[]; activeNames: string[] }) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return <div className="settings-archived">
    <Button type="button" variant="subtle" color="gray" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收合已封存" : `已封存 ${items.length} 個`}</Button>
    {open && <><p>歷史紀錄仍保留。恢復後記帳時又可以選。</p><ul>{items.map((item) => <ArchivedRow key={item.id} item={item} activeNames={activeNames} />)}</ul></>}
  </div>;
}
