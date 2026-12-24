"use client";

import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Button, Select, Tabs } from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import { useMediaQuery } from "@mantine/hooks";
import { CalendarDays, ChevronDown, X } from "lucide-react";
import { api, failureText } from "@/shared/ui/api";
import { CategoryTile } from "@/shared/ui/category-tile";
import { CategoryTiles } from "@/shared/ui/category-tiles";
import { categoryIcon } from "@/shared/ui/category-icons";
import { numberFieldProps, ruleValidator, ruleValue } from "@/shared/ui/form-number-field";
import { money, shortDate, taipeiToday } from "@/shared/ui/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/shared/ui/idempotency-key";
import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import { pressAmountKey, type AmountKey } from "../domain/amount-expression";
import { entryTitle, suggestedEntryTitle } from "../domain/entry-title";
import { AmountKeypad } from "./amount-keypad";
import { checkEntryAmount } from "./entry-amount";
import { EntryAmountField } from "./entry-amount-field";
import type { EntryDraft, SavedEntry } from "./entry-types";
import { useEntryChoices } from "./use-entry-choices";
import type { EntrySettings } from "./use-entry-settings";
import { useKeyboardInset } from "./use-keyboard-inset";

type QuickValues = { title: string; merchant: string; note: string; amount: string };
const NOTICE_MS = 4000;

function dateLabel(value: string) {
  const today = taipeiToday();
  if (value === today) return "今天";
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  return value === yesterday ? "昨天" : shortDate(value);
}

/** 記支出與收入（2026-12-24 改版）：手機有固定的數字鍵盤，電腦直接用鍵盤打。 */
export function QuickEntryForm({ ref, settings, settingsFailed, date, onDateChange, entryType, onEntryTypeChange, onCancel, onSaved, onSavedAndNext }: {
  ref: Ref<EntryDraft>;
  settings: EntrySettings | null;
  settingsFailed: boolean;
  date: string;
  onDateChange: (date: string) => void;
  entryType: "支出" | "收入";
  onEntryTypeChange: (type: string) => void;
  onCancel: () => void;
  onSaved: (entry: SavedEntry) => void;
  onSavedAndNext: (entry: SavedEntry) => void;
}) {
  const kind = entryType === "收入" ? "income" : "expense";
  const keypad = useMediaQuery("(max-width: 920px)", false, { getInitialValueInEffect: false });
  const saveKey = useIdempotencyKey();
  const form = useLedgerForm<QuickValues>({
    mode: "controlled",
    initialValues: { title: "", merchant: "", note: "", amount: "" },
    validate: { amount: ruleValidator(checkEntryAmount) },
  });
  const { title, merchant, note, amount } = form.values;
  const choices = useEntryChoices(settings, kind);
  const [categoryMissing, setCategoryMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // 用「存並記下一筆」存過之後，關閉時不留草稿：已存的都存好了，填一半的下一筆不保留（TX-F45）。
  const [continued, setContinued] = useState(false);
  // 留下來的金額還沒動過；這時按數字會重新輸入（TX-F51）。
  const [fresh, setFresh] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  useKeyboardInset(formRef);

  useImperativeHandle(ref, () => ({ hasInput: () => !continued && [title, merchant, note, amount].some((value) => value.trim() !== "") }), [continued, title, merchant, note, amount]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), NOTICE_MS);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  // 手機的分類排成一排：打開或換分類時，讓選到的那一格看得到（NV-F26）。
  useEffect(() => {
    const rows = formRef.current?.querySelectorAll<HTMLElement>(".category-tiles-grid, .category-tiles-children");
    if (!rows?.length) return;
    const reveal = (row: Element) => {
      const selected = row.querySelector<HTMLElement>('[aria-checked="true"]');
      if (!selected) return;
      const rowBox = row.getBoundingClientRect();
      const box = selected.getBoundingClientRect();
      if (box.left < rowBox.left || box.right > rowBox.right) row.scrollLeft += box.left + box.width / 2 - rowBox.left - rowBox.width / 2;
    };
    // 收起來的草稿重新打開時，尺寸從 0 變回來，也會觸發。
    const observer = new ResizeObserver((entries) => entries.forEach((entry) => reveal(entry.target)));
    rows.forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [choices.categoryId, choices.categories.length, kind]);

  const amountInput = () => formRef.current?.querySelector<HTMLInputElement>('input[name="amount"]');
  const amountProps = numberFieldProps(form, "amount");
  const categoryName = choices.category?.name;
  const tileNames = [categoryName, choices.parentCategory?.name];

  function changeAmount(next: string) {
    setFresh(false);
    amountProps.onChange(next);
  }
  function pressKey(key: AmountKey) {
    changeAmount(pressAmountKey(amount, key, fresh));
    // 從商家、項目按過來時收起系統鍵盤；金額欄位本身不會叫出鍵盤。
    if (document.activeElement !== amountInput()) amountInput()?.focus({ preventScroll: true });
  }

  async function submit(andNext: boolean) {
    if (saving || !settings) return;
    const missing = kind === "expense" && !choices.categoryId;
    setCategoryMissing(missing);
    if (form.validate().hasErrors) { amountInput()?.focus(); return; }
    if (missing) { formRef.current?.querySelector<HTMLElement>(".category-tiles-option")?.focus(); return; }
    setError("");
    setNotice("");
    setSaving(true);
    const entry = { title: entryTitle({ title, merchant, categoryName, kind }), amount: ruleValue(checkEntryAmount, amount) };
    const endpoint = "/api/v1/transactions";
    const payload = JSON.stringify({
      kind, ...entry, transactionDate: date,
      merchant: merchant.trim() || undefined, note: note.trim() || undefined,
      categoryId: choices.categoryId ?? undefined, ...choices.payment,
    });
    const result = await api(endpoint, { method: "POST", idempotencyKey: saveKey.keyFor(endpoint + payload), body: payload });
    setSaving(false);
    if (!result.ok) { setError(failureText(result, "儲存失敗，請檢查資料後重試", CONNECTION_LOST_MESSAGE)); return; }
    window.dispatchEvent(new Event("ledger:updated"));
    if (!andNext) { onSaved(entry); return; }
    // 同樣內容再存一次是新的一筆，不是重送。
    saveKey.clear();
    form.setValues({ title: "", merchant: "", amount: String(entry.amount) });
    form.resetTouched();
    setContinued(true);
    setFresh(true);
    setNotice(`已儲存「${entry.title}」${money(entry.amount)}`);
    onSavedAndNext(entry);
    window.setTimeout(() => { amountInput()?.focus({ preventScroll: true }); amountInput()?.select(); });
  }

  /** 手機按「前往」時跳到下一格或收起鍵盤；電腦照瀏覽器預設，Enter 就是儲存。選字中的 Enter 不算。 */
  const isMobileEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!keypad || event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return false;
    event.preventDefault();
    return true;
  };
  const chevron = <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />;
  const selectProps = { variant: "unstyled", allowDeselect: false, rightSection: chevron, rightSectionPointerEvents: "none", className: "entry-select" } as const;

  return <form ref={formRef} className="entry-quick" noValidate onSubmit={(event) => { event.preventDefault(); void submit(false); }}>
    <h2 className="visually-hidden">記一筆</h2>
    <header className="entry-quick-head">
      <Tabs value={entryType} onChange={(type) => { if (type) { setCategoryMissing(false); onEntryTypeChange(type); } }} variant="unstyled">
        <Tabs.List className="entry-quick-tabs" aria-label="記帳類型">{["支出", "收入"].map((type) => <Tabs.Tab key={type} value={type}>{type}</Tabs.Tab>)}</Tabs.List>
      </Tabs>
      <DatePickerInput
        className="entry-transaction-date" name="transactionDate" aria-label="日期" variant="unstyled" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }}
        leftSection={<CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />} leftSectionPointerEvents="none" rightSection={chevron} rightSectionPointerEvents="none"
        value={date} valueFormatter={({ date: value }) => typeof value === "string" ? dateLabel(value) : ""} onChange={(value) => value && onDateChange(value)}
      />
      <button type="button" className="entry-close" aria-label="關閉" onClick={onCancel}><X size={20} strokeWidth={1.75} aria-hidden="true" /></button>
    </header>
    {(error || (settingsFailed && !settings)) && <p className="form-error" role="alert">{error || "無法載入分類與付款來源，請重新開啟表單"}</p>}
    <div className="entry-quick-scroll">
      <div className="entry-card" data-tone={categoryIcon(tileNames, kind).tone}>
        <EntryAmountField {...form.getInputProps("amount")} onBlur={amountProps.onBlur} value={amount} onChange={changeAmount} keypad={keypad} fresh={fresh} />
        <div className="entry-name">
          <CategoryTile names={tileNames} kind={kind} />
          <label className="entry-text"><span aria-hidden="true">商家</span>
            <input name="merchant" aria-label="商家" placeholder="選填" maxLength={120} autoComplete="off" enterKeyHint="next" {...form.getInputProps("merchant")} onKeyDown={(event) => { if (isMobileEnter(event)) titleRef.current?.focus(); }} />
          </label>
          <label className="entry-text"><span aria-hidden="true">項目</span>
            <input ref={titleRef} name="title" aria-label="項目" placeholder={suggestedEntryTitle({ merchant, categoryName, kind }) || "選填"} maxLength={120} autoComplete="off" enterKeyHint="done" {...form.getInputProps("title")} onKeyDown={(event) => { if (isMobileEnter(event)) event.currentTarget.blur(); }} />
          </label>
        </div>
        <div className="entry-meta">
          {kind === "expense" && <>
            <Select {...selectProps} name="paymentSourceId" label="付款來源" aria-label="付款來源" placeholder="選擇" value={choices.sourceId} onChange={choices.chooseSource} data={choices.sourceOptions} />
            <Select {...selectProps} name="paymentMethod" label="付款方式" aria-label="付款方式" value={choices.method} onChange={choices.chooseMethod} data={choices.methodOptions} />
          </>}
          <label className="entry-note"><span aria-hidden="true">備註</span>
            <textarea name="note" aria-label="備註" placeholder="選填" maxLength={500} rows={1} {...form.getInputProps("note")} onBlurCapture={(event) => { event.currentTarget.scrollTop = 0; }} />
          </label>
        </div>
      </div>
      <div className="entry-categories" data-loading={settings ? undefined : "true"}>
        <CategoryTiles categories={choices.categories} value={choices.categoryId} onChange={(value) => { setCategoryMissing(false); choices.chooseCategory(value); }} kind={kind} error={categoryMissing ? "請選擇分類" : undefined} />
      </div>
      {keypad && <AmountKeypad onPress={pressKey} />}
    </div>
    {notice && <p className="entry-notice" role="status">{notice}</p>}
    <footer className="entry-quick-actions">
      <Button type="button" variant="subtle" className="entry-save-next" disabled={!settings || saving} onClick={() => void submit(true)}>存並記下一筆</Button>
      <Button type="submit" loading={saving} disabled={!settings}>{saving ? "儲存中…" : "儲存"}</Button>
    </footer>
  </form>;
}
