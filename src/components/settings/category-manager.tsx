"use client";

import { useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Button, SegmentedControl, Select } from "@mantine/core";
import { CategoryTile } from "@/components/category-tile";
import { ReorderModal, type ReorderItem } from "@/components/reorder-modal";
import { orderedCategories } from "@/lib/categories";
import { send, useSettings, type Category } from "./settings-data";
import { SettingsFrame, SettingsLoadError } from "./settings-frame";
import { AddSheet, ArchivedList, ItemSheet } from "./settings-parts";

type Kind = Category["kind"];
const KIND_LABEL: Record<Kind, string> = { expense: "支出", income: "收入" };

export function CategoryManager() {
  const { settings, loadFailed, refresh, mutate, saveDefaults } = useSettings();
  const [kind, setKind] = useState<Kind>("expense");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [reordering, setReordering] = useState(false);

  const all = settings?.categories ?? [];
  const items = all.filter((item) => item.kind === kind);
  const active = orderedCategories(items, (item) => !item.archived).map(({ category }) => category);
  const parents = active.filter((item) => !item.parentCategoryId);
  const childrenOf = (id: string) => active.filter((item) => item.parentCategoryId === id);
  const byId = new Map(all.map((item) => [item.categoryId, item]));
  const parentOf = (item: Category) => item.parentCategoryId ? byId.get(item.parentCategoryId) : undefined;
  const path = (item: Category) => parentOf(item) ? `${parentOf(item)!.name} › ${item.name}` : item.name;
  const count = (target: Kind) => all.filter((item) => item.kind === target && !item.archived).length;
  const isDefault = (item: Category) => settings?.defaults.category?.categoryId === item.categoryId;
  const tile = (item: Category) => <CategoryTile names={[item.name, parentOf(item)?.name]} kind={item.kind} size="sm" />;
  const label = KIND_LABEL[kind];

  const editRow = (item: Category) => <button type="button" className="manage-row-main" aria-label={`編輯「${item.name}」`} onClick={() => setEditing(item.categoryId)}>
    {tile(item)}
    <span className="manage-row-name">{item.name}{isDefault(item) && <span className="settings-default">預設</span>}</span>
  </button>;

  const edited = editing ? byId.get(editing) : undefined;
  const editedChildren = edited ? childrenOf(edited.categoryId).length : 0;
  const reorderItems: ReorderItem[] = parents.map((parent) => ({
    id: parent.categoryId, label: parent.name, leading: tile(parent),
    children: childrenOf(parent.categoryId).map((child) => ({ id: child.categoryId, label: child.name, leading: tile(child) })),
  }));

  return <SettingsFrame section="categories" title="分類" actions={settings && <>
    {active.length > 1 && <Button type="button" variant="default" aria-label={`調整${label}分類的順序`} onClick={() => setReordering(true)}>調整順序</Button>}
    <Button type="button" color="ledger" leftSection={<Plus size={16} strokeWidth={2.2} aria-hidden="true" />} aria-label={`新增${label}分類`} onClick={() => setAdding(true)}>新增</Button>
  </>}>
    {loadFailed && <SettingsLoadError hasData={!!settings} onRetry={() => void refresh()} />}
    {!settings && !loadFailed && <p role="status" className="settings-loading">載入設定中…</p>}
    {settings && <section className="panel settings-panel manage-panel" aria-label={`${label}分類`}>
      <SegmentedControl aria-label="分類類型" className="manage-kind" value={kind} onChange={(value) => { setKind(value as Kind); setExpanded([]); }} data={[
        { value: "expense", label: `支出 ${count("expense")}` },
        { value: "income", label: `收入 ${count("income")}` },
      ]} />
      {parents.length === 0
        ? <p className="settings-help">還沒有{label}分類。按「新增」加一個。</p>
        : <ul className="manage-list">{parents.map((parent) => {
          const children = childrenOf(parent.categoryId);
          const open = expanded.includes(parent.categoryId);
          return <li key={parent.categoryId} className="manage-item">
            <div className="manage-row">
              {editRow(parent)}
              {children.length > 0 && <>
                <div className="manage-chips">{children.map((child) => <button key={child.categoryId} type="button" className="manage-chip" aria-label={`編輯「${child.name}」`} onClick={() => setEditing(child.categoryId)}>{child.name}{isDefault(child) && "・預設"}</button>)}</div>
                <button type="button" className="manage-toggle" aria-expanded={open} aria-label={`${open ? "收合" : "展開"}「${parent.name}」的 ${children.length} 個子類別`} onClick={() => setExpanded(open ? expanded.filter((id) => id !== parent.categoryId) : [...expanded, parent.categoryId])}>
                  {children.length} 個子類別<ChevronDown size={16} strokeWidth={2} aria-hidden="true" data-open={open || undefined} />
                </button>
              </>}
            </div>
            {children.length > 0 && open && <ul className="manage-children">{children.map((child) => <li key={child.categoryId} className="manage-row">{editRow(child)}</li>)}</ul>}
          </li>;
        })}</ul>}
      <ArchivedList
        activeNames={active.map(path)}
        items={orderedCategories(items, (item) => item.archived).map(({ category: item, label: itemPath }) => ({ id: item.categoryId, name: itemPath, onRestore: () => mutate(() => send(`/api/v1/categories/${item.categoryId}/restore`, "POST", undefined, item.version)) }))}
      />
    </section>}

    {edited && <ItemSheet
      name={edited.name}
      leading={tile(edited)}
      meta={parentOf(edited) ? `${parentOf(edited)!.name} 的子類別` : `${KIND_LABEL[edited.kind]}${editedChildren ? `・${editedChildren} 個子類別` : ""}`}
      isDefault={isDefault(edited)}
      onRename={(name) => {
        const sibling = all.some((item) => !item.archived && item.categoryId !== edited.categoryId && item.kind === edited.kind && item.name === name && (item.parentCategoryId ?? null) === (edited.parentCategoryId ?? null));
        return sibling ? Promise.resolve({ ok: false, message: `已經有「${name}」了。` }) : mutate(() => send(`/api/v1/categories/${edited.categoryId}`, "PATCH", { name }, edited.version));
      }}
      addChild={edited.parentCategoryId ? undefined : (name) => (childrenOf(edited.categoryId).some((child) => child.name === name)
        ? Promise.resolve({ ok: false, message: `已經有「${name}」了。` })
        : mutate(() => send("/api/v1/categories", "POST", { name, kind: edited.kind, parentCategoryId: edited.categoryId })))}
      setDefault={edited.kind === "expense" ? { label: "設為記帳預設分類", run: () => saveDefaults({ defaultCategoryId: edited.categoryId }) } : undefined}
      archiveText={`記帳時不會再出現這個分類${editedChildren ? `，底下 ${editedChildren} 個子類別也會一起封存` : ""}，過去的紀錄仍會顯示它。之後可以在「已封存」裡恢復。`}
      onArchive={() => mutate(() => send(`/api/v1/categories/${edited.categoryId}/archive`, "POST", undefined, edited.version))}
      onClose={() => setEditing(null)}
    />}

    {adding && <AddSheet
      title={`新增${label}分類`}
      placeholder={kind === "expense" ? "例如：餐飲" : "例如：薪資"}
      extra={parents.length > 0 && <Select name="parentCategoryId" label="放在" defaultValue="__top__" allowDeselect={false} comboboxProps={{ withinPortal: false }} data={[{ value: "__top__", label: "不放在大類下" }, ...parents.map((item) => ({ value: item.categoryId, label: `「${item.name}」底下` }))]} />}
      onAdd={(name, form) => {
        const chosen = String(form.get("parentCategoryId") ?? "__top__");
        const parentCategoryId = chosen === "__top__" ? null : chosen;
        // 同一層不能重名；不同大類底下可以各有一個「其他」。
        const sibling = items.some((item) => !item.archived && item.name === name && (item.parentCategoryId ?? null) === parentCategoryId);
        return sibling ? Promise.resolve({ ok: false, message: `已經有「${name}」了。` }) : mutate(() => send("/api/v1/categories", "POST", { name, kind, ...(parentCategoryId ? { parentCategoryId } : {}) }));
      }}
      onClose={() => setAdding(false)}
    />}

    {reordering && <ReorderModal
      title={`調整${label}分類的順序`}
      hint="按住左邊的把手上下拖曳。子類別只會在自己的大類底下移動，大類移動時子類別會跟著走。"
      items={reorderItems}
      onSave={(ids) => mutate(() => send("/api/v1/settings/order", "PUT", { list: kind === "expense" ? "expense_categories" : "income_categories", ids }))}
      onClose={() => setReordering(false)}
    />}
  </SettingsFrame>;
}
