"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Modal } from "@mantine/core";
import { taipeiToday } from "@/shared/ui/format";
import { DebtEntryForm, type DebtDirection } from "./debt-entry-form";
import type { EntryDraft, SavedEntry } from "./entry-types";
import { QuickEntryForm } from "./quick-entry-form";
import type { EntrySettings } from "./use-entry-settings";

/** 記一筆的外框：Esc、點背景與焦點歸還。支出、收入與往來各有自己的表單。 */
export function EntrySheet({
  open, settings, settingsFailed, initialDate, entryType, onEntryTypeChange, advanceType, onAdvanceTypeChange, debtDirection, onDebtDirectionChange, onDismiss, onCancel, onSaved, onSavedAndNext,
}: {
  open: boolean;
  settings: EntrySettings | null;
  settingsFailed: boolean;
  /** 外部指定的預設日期（例如月曆的空日期）；id 不同就重新帶入。 */
  initialDate?: { date: string; id: number } | null;
  entryType: string;
  onEntryTypeChange: (type: string) => void;
  advanceType: string;
  onAdvanceTypeChange: (type: string) => void;
  debtDirection: DebtDirection;
  onDebtDirectionChange: (direction: DebtDirection) => void;
  onDismiss: (hasInput: boolean) => void;
  onCancel: () => void;
  onSaved: (entry: SavedEntry) => void;
  /** 按「存並記下一筆」存好一筆、表單留著時呼叫（頁面要重新整理數字，但不關表單）。 */
  onSavedAndNext: (entry: SavedEntry) => void;
}) {
  const draft = useRef<EntryDraft>(null);
  const [date, setDate] = useState(initialDate?.date ?? taipeiToday());
  const [appliedDateId, setAppliedDateId] = useState(initialDate?.id);
  if (initialDate && initialDate.id !== appliedDateId) {
    setAppliedDateId(initialDate.id);
    setDate(initialDate.date);
  }
  // 關閉或卸載後把焦點還給打開表單的按鈕。Mantine 內建的歸還在 keepMounted、或一掛載就是開啟狀態時抓不到觸發元素，
  // 所以在焦點鎖定移動焦點之前（layout effect）自己記下來；焦點還留在表單裡或掉回 body 時才還回去。
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      window.setTimeout(() => {
        const active = document.activeElement;
        const stranded = !active || active === document.body || Boolean(active.closest('[aria-label="記一筆"]'));
        if (trigger?.isConnected && stranded) trigger.focus({ preventScroll: true });
      });
    };
  }, [open]);

  const quick = entryType === "支出" || entryType === "收入";
  const shared = { ref: draft, settings, settingsFailed, date, onDateChange: setDate, onEntryTypeChange, onCancel, onSaved };
  // Mantine Modal：Esc、點背景可能是誤觸，有輸入內容時留著草稿；按 ✕（往來是「取消」）才是真的不要。
  // keepMounted 讓關掉後草稿還在。手機貼底、桌機置中由 CSS 決定。
  return <Modal.Root opened={open} onClose={() => onDismiss(draft.current?.hasInput() ?? false)} keepMounted returnFocus={false} size={560} centered classNames={{ inner: "entry-sheet-inner", overlay: "sheet-overlay entry-sheet-overlay", content: quick ? "entry-sheet entry-sheet-quick" : "entry-sheet" }}>
    <Modal.Overlay />
    <Modal.Content aria-label="記一筆">
      {quick
        ? <QuickEntryForm {...shared} entryType={entryType} onSavedAndNext={onSavedAndNext} />
        : <DebtEntryForm {...shared} entryType={entryType} advanceType={advanceType} onAdvanceTypeChange={onAdvanceTypeChange} debtDirection={debtDirection} onDebtDirectionChange={onDebtDirectionChange} />}
    </Modal.Content>
  </Modal.Root>;
}
