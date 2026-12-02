"use client";

import { useState, type ReactNode } from "react";
import { Button, Modal } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { GripVertical } from "lucide-react";

export type ReorderItem = { id: string; label: string; leading?: ReactNode; children?: ReorderItem[] };
type Outcome = { ok: true } | { ok: false; message: string };

/** 大類後面接它的子類別，就是送給伺服器的完整清單。 */
export const flattenOrder = (items: ReorderItem[]) => items.flatMap((item) => [item.id, ...(item.children ?? []).map((child) => child.id)]);

function SortableRow({ item, onChildrenChange }: { item: ReorderItem; onChildrenChange: (children: ReorderItem[]) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  // 只上下移動：忽略水平位移，拖曳中的列不會被拉出清單。
  const style = { transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined, transition };
  return <li ref={setNodeRef} style={style} className="reorder-item" data-dragging={isDragging || undefined}>
    <div className="reorder-row">
      <button type="button" ref={setActivatorNodeRef} className="reorder-handle" aria-label={`拖曳調整「${item.label}」的位置`} {...attributes} {...listeners}>
        <GripVertical size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {item.leading}
      <span className="reorder-label">{item.label}</span>
    </div>
    {item.children && item.children.length > 1 && <SortableList items={item.children} onChange={onChildrenChange} nested />}
    {item.children && item.children.length === 1 && <ul className="reorder-list" data-nested><li className="reorder-item"><div className="reorder-row reorder-row-single">{item.children[0].leading}<span className="reorder-label">{item.children[0].label}</span></div></li></ul>}
  </li>;
}

/** 每一層各自一個拖曳範圍：大類只在大類之間換位置，子類別只在同一個大類底下換。 */
function SortableList({ items, onChange, nested = false }: { items: ReorderItem[]; onChange: (items: ReorderItem[]) => void; nested?: boolean }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function dragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = items.findIndex((item) => item.id === active.id);
    const to = items.findIndex((item) => item.id === over.id);
    if (from >= 0 && to >= 0) onChange(arrayMove(items, from, to));
  }
  return <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd} accessibility={{
    screenReaderInstructions: { draggable: "按空白鍵拿起，用上下鍵移動，再按一次空白鍵放下；按 Esc 取消。" },
    announcements: {
      onDragStart: ({ active }) => `已拿起第 ${items.findIndex((item) => item.id === active.id) + 1} 項。`,
      onDragOver: ({ over }) => over ? `移到第 ${items.findIndex((item) => item.id === over.id) + 1} 個位置。` : "",
      onDragEnd: ({ over }) => over ? `放在第 ${items.findIndex((item) => item.id === over.id) + 1} 個位置。` : "已放下。",
      onDragCancel: () => "已取消，回到原本的位置。",
    },
  }}>
    <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
      <ul className="reorder-list" data-nested={nested || undefined}>
        {items.map((item) => <SortableRow key={item.id} item={item} onChildrenChange={(children) => onChange(items.map((entry) => entry.id === item.id ? { ...entry, children } : entry))} />)}
      </ul>
    </SortableContext>
  </DndContext>;
}

/** 調整順序：在面板裡拖曳，按「完成」才一次儲存；取消或關掉面板就維持原本的順序。 */
export function ReorderModal({ title, hint, items, onSave, onClose }: {
  title: string;
  hint?: string;
  items: ReorderItem[];
  onSave: (ids: string[]) => Promise<Outcome>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(items);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const compact = useMediaQuery("(max-width: 640px)", false, { getInitialValueInEffect: false });
  const changed = flattenOrder(draft).join() !== flattenOrder(items).join();

  async function save() {
    if (!changed) { onClose(); return; }
    setBusy(true);
    setError("");
    const outcome = await onSave(flattenOrder(draft));
    setBusy(false);
    if (outcome.ok) onClose();
    else setError(outcome.message);
  }

  return <Modal opened onClose={onClose} title={title} fullScreen={compact} centered classNames={{ body: "reorder-body" }}>
    <p className="settings-help">{hint ?? "按住左邊的把手上下拖曳，排好後按「完成」。"}</p>
    <SortableList items={draft} onChange={setDraft} />
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="settings-form-actions reorder-actions">
      <Button type="button" variant="default" onClick={onClose} disabled={busy}>取消</Button>
      <Button type="button" color="ledger" onClick={() => void save()} loading={busy}>完成</Button>
    </div>
  </Modal>;
}
