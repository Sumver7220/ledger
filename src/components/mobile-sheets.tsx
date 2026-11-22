"use client";

import { GuardedLink as Link } from "@/components/navigation-guard";
import { requestAnalysisRestart } from "@/lib/analysis-restart";
import { FocusEvent, FormEvent, useEffect, useRef, useState } from "react";
import { Button, NavLink, SegmentedControl, Select, TextInput } from "@mantine/core";
import { AmountInput } from "@/components/amount-input";
import { checkAmount } from "@/lib/amount-input";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { CounterpartyField, counterpartyFromForm, useCounterparties } from "@/components/counterparty-field";
import { paymentMethodLabel, paymentMethods, suggestedPaymentMethod } from "@/lib/payment-methods";
import { categorySelectData } from "@/lib/categories";
import { CategoryPicker } from "./category-picker";

type EntrySettings = Schemas["Settings"];
export type SavedEntry = { title: string; amount: number };

function useSheetAccessibility(onClose: () => void, open = true) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!open || !sheet) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getFocusable = () => [...sheet.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    (sheet.querySelector<HTMLElement>("[data-autofocus]") ?? sheet.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled]), a[href]') ?? sheet).focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // 下拉選單或日期面板開著時，Esc 只關閉它們，不能連表單一起關掉。
        if (sheet.querySelector('[aria-haspopup][aria-expanded="true"]')) return;
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      if (!focusable.length) { event.preventDefault(); sheet.focus(); return; }
      if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === focusable.at(-1)) { event.preventDefault(); focusable[0]?.focus(); }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => { document.removeEventListener("keydown", handleKeyDown, true); previousFocus?.focus(); };
  }, [open]);
  return sheetRef;
}

export function MoreSheet({ month, pathname, readOnly = false, onClose }: { month: string; pathname: string; readOnly?: boolean; onClose: () => void }) {
  const sheetRef = useSheetAccessibility(onClose);
  const items = [
    ["預算", `/budgets/${month}`], ["固定與分期", "/scheduled"],
    // 查看對方帳本時只列開放的頁面。
    ...(readOnly ? [] : [["帳單對帳", "/reconcile"], ["設定", "/settings"]]),
  ];

  return <div className="sheet-backdrop" onClick={onClose}>
    <section ref={sheetRef} className="mobile-sheet more-sheet" role="dialog" aria-modal="true" aria-label="更多" aria-labelledby="more-title" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
      <h2 id="more-title">更多</h2>
      <nav aria-label="更多頁面">{items.map(([label, href]) => {
        const route = href.startsWith("/budgets/") ? "/budgets" : href;
        const current = pathname === route || pathname.startsWith(`${route}/`) || (route === "/settings" && pathname.startsWith("/import"));
        return <NavLink key={href} component={Link} href={href} label={label} active={current} aria-current={current ? "page" : undefined} rightSection={current ? <span className="more-current-note">目前頁面</span> : undefined} onNavigate={() => { if (href === "/analysis") requestAnalysisRestart(); onClose(); }} />;
      })}</nav>
      <Button type="button" variant="default" onClick={onClose}>關閉</Button>
    </section>
  </div>;
}

export function EntrySheet({
  open, initialDate, entryType, onEntryTypeChange, advanceType, onAdvanceTypeChange, debtDirection, onDebtDirectionChange, onDismiss, onCancel, onSaved,
}: {
  open: boolean;
  /** 外部指定的預設日期（例如月曆的空日期）；id 不同就重新帶入。 */
  initialDate?: { date: string; id: number } | null;
  entryType: string;
  onEntryTypeChange: (type: string) => void;
  advanceType: string;
  onAdvanceTypeChange: (type: string) => void;
  debtDirection: "lent" | "borrowed";
  onDebtDirectionChange: (direction: "lent" | "borrowed") => void;
  onDismiss: (hasInput: boolean) => void;
  onCancel: () => void;
  onSaved: (entry: SavedEntry) => void;
}) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const saveKey = useIdempotencyKey();
  // Esc 或點背景可能是誤觸，有輸入內容時要留著；按「取消」才是真的不要。
  function dismiss() {
    const form = formRef.current ? new FormData(formRef.current) : null;
    const hasInput = ["title", "merchant", "amount", "counterparty", "shareAmount"].some((name) => form?.getAll(name).some((value) => String(value).trim()));
    onDismiss(Boolean(hasInput));
  }
  const sheetRef = useSheetAccessibility(dismiss, open);
  const [settings, setSettings] = useState<EntrySettings | null>(null);
  const [error, setError] = useState("");
  // 欄位鍵：amount、selfShare、share-<index>。錯誤顯示在欄位下方，並以 aria-describedby 關聯。
  const [amountErrors, setAmountErrors] = useState<Record<string, string>>({});
  function setAmountError(key: string, message: string) {
    setAmountErrors((current) => {
      if ((current[key] ?? "") === message) return current;
      const next = { ...current };
      if (message) next[key] = message; else delete next[key];
      return next;
    });
  }
  // 失焦時只檢查已填的值；修正後即時清除錯誤。都不改動欄位內容。
  function revalidateAmount(key: string, min: 0 | 1, value: number | string) {
    if (amountErrors[key]) { const check = checkAmount(value, { min }); setAmountError(key, check.ok ? "" : check.message); }
  }
  function amountFieldProps(key: string, min: 0 | 1) {
    return {
      "data-amount-key": key,
      withAsterisk: true,
      error: amountErrors[key] || undefined,
      onBlur: (event: FocusEvent<HTMLInputElement>) => {
        const text = event.currentTarget.value;
        if (text.trim()) { const check = checkAmount(text, { min }); setAmountError(key, check.ok ? "" : check.message); }
      },
    };
  }
  const [busy, setBusy] = useState(false);
  const counterparties = useCounterparties();
  const [shareRowCount, setShareRowCount] = useState(1);
  const splitAmounts = useRef({ total: 0, self: 0, shares: [0] });
  const splitHint = useRef<HTMLParagraphElement | null>(null);
  function updateSplitAmount(field: "total" | "self" | number, value: unknown) {
    const amount = Number(value) || 0;
    if (field === "total") splitAmounts.current.total = amount;
    else if (field === "self") splitAmounts.current.self = amount;
    else splitAmounts.current.shares[field] = amount;
    const difference = splitAmounts.current.total - splitAmounts.current.self - splitAmounts.current.shares.reduce((sum, share) => sum + share, 0);
    if (splitHint.current) splitHint.current.textContent = difference >= 0 ? `還差 ${difference}` : `超出 ${Math.abs(difference)}`;
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
  const [transactionDate, setTransactionDate] = useState(initialDate?.date ?? today);
  const [appliedDateId, setAppliedDateId] = useState(initialDate?.id);
  if (initialDate && initialDate.id !== appliedDateId) {
    setAppliedDateId(initialDate.id);
    setTransactionDate(initialDate.date);
  }
  const [dueDate, setDueDate] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [categoryChoice, setCategoryChoice] = useState<{ income?: string | null; expense?: string | null }>({});
  const [sourceChoice, setSourceChoice] = useState<string | null | undefined>(undefined);
  // 手動選過付款方式後，換來源不能把 LINE Pay 等選擇蓋回去。
  const [methodChoice, setMethodChoice] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void fetch("/api/v1/settings", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("無法載入分類與付款來源");
      const result = await response.json() as EntrySettings;
      if (active) setSettings(result);
    }).catch(() => { if (active) setError("無法載入分類與付款來源，請重新開啟表單"); });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    // 點儲存、按 Enter、先切換欄位再儲存都走這裡；以畫面上的原始文字驗證，非法時不送出。
    const isSplit = entryType === "代墊" && advanceType === "我先付款";
    const amountFields = [
      { key: "amount", raw: form.get("amount"), min: 1 as const },
      ...(isSplit ? [
        { key: "selfShare", raw: form.get("selfShare"), min: 0 as const },
        ...form.getAll("shareAmount").map((raw, index) => ({ key: `share-${index}`, raw, min: 1 as const })),
      ] : []),
    ].map((field) => ({ ...field, check: checkAmount(field.raw, { min: field.min }) }));
    const invalid = amountFields.flatMap((field) => field.check.ok ? [] : [{ key: field.key, message: field.check.message }]);
    setAmountErrors(Object.fromEntries(invalid.map((field) => [field.key, field.message])));
    if (invalid.length) {
      setError("");
      formElement.querySelector<HTMLElement>(`[data-amount-key="${invalid[0]!.key}"]`)?.focus();
      return;
    }
    const amountOf = (key: string) => { const check = amountFields.find((field) => field.key === key)?.check; return check?.ok ? check.value : 0; };
    setBusy(true);
    setError("");
    try {
      const title = String(form.get("title") ?? "").trim();
      const amount = amountOf("amount");
      const transactionDate = String(form.get("transactionDate") ?? "");
      let endpoint = "/api/v1/transactions";
      let body: Record<string, unknown> = {
        kind: entryType === "支出" ? "expense" : "income", title, amount, transactionDate,
        merchant: String(form.get("merchant") ?? "").trim() || undefined,
        categoryId: String(form.get("categoryId") ?? "") || undefined,
        paymentMethod: String(form.get("paymentMethod") ?? "cash"),
        paymentSourceId: String(form.get("paymentSourceId") ?? "") || undefined,
      };
      if (entryType === "借款") {
        endpoint = "/api/v1/debts";
        body = { counterparty: counterpartyFromForm(form), direction: debtDirection, originalAmount: amount, occurredOn: transactionDate, dueOn: String(form.get("dueOn") ?? "") || undefined, description: title || undefined };
      } else if (entryType === "代墊" && advanceType === "我先付款") {
        endpoint = "/api/v1/split-payments";
        const amounts = form.getAll("shareAmount").map((_, index) => amountOf(`share-${index}`));
        const selfShare = amountOf("selfShare");
        body = { title, paymentTotal: amount, selfShare, shares: amounts.map((shareAmount, index) => ({ counterparty: counterpartyFromForm(form, index), amount: shareAmount })), transactionDate, categoryId: String(form.get("categoryId") ?? "") || undefined, paymentMethod: String(form.get("paymentMethod") ?? "cash"), paymentSourceId: String(form.get("paymentSourceId") ?? "") || undefined };
      } else if (entryType === "代墊") {
        endpoint = "/api/v1/paid-by-other";
        body = { title, amount, transactionDate, payer: counterpartyFromForm(form) };
      }
      const payload = JSON.stringify(body);
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": saveKey.keyFor(endpoint + payload) },
        body: payload,
      }).catch(() => null);
      if (!response) {
        setError(CONNECTION_LOST_MESSAGE);
        return;
      }
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error?.message ?? "儲存失敗，請檢查資料後重試");
      window.dispatchEvent(new Event("ledger:updated"));
      onSaved({ title: title || String(form.get("counterparty") ?? "").trim(), amount });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "儲存失敗，請重試");
    } finally {
      setBusy(false);
    }
  }

  const categoryKind = entryType === "收入" ? "income" : "expense";
  const activeCategories = settings?.categories.filter((category) => !category.archived && category.kind === categoryKind) ?? [];
  const activeSources = settings?.paymentSources.filter((source) => !source.archived) ?? [];
  const categoryValue = categoryChoice[categoryKind] !== undefined ? categoryChoice[categoryKind] ?? null : categoryKind === "expense" ? settings?.defaults.category?.categoryId ?? null : null;
  const sourceValue = sourceChoice !== undefined ? sourceChoice : settings?.defaults.paymentSource?.paymentSourceId ?? null;
  const categoryOptions = categorySelectData(activeCategories);
  const categoryName = categoryOptions.find((option) => option.value === categoryValue)?.label;
  const chooseCategory = (value: string | null) => setCategoryChoice((choice) => ({ ...choice, [categoryKind]: value }));
  const selectedSource = activeSources.find((source) => source.paymentSourceId === sourceValue);
  const sourceName = selectedSource?.name;
  const methodValue = methodChoice ?? (sourceChoice === undefined ? settings?.defaults.paymentMethod : null) ?? suggestedPaymentMethod(selectedSource?.sourceType);
  const methodName = paymentMethodLabel(methodValue);
  const paymentSummary = sourceName === methodName ? sourceName : `${sourceName ?? "未選付款來源"}（${methodName}）`;
  const isSimpleEntry = entryType === "支出" || entryType === "收入";
  // 沒有預設分類時支出存不了，摘要藏不住這個選擇，直接展開。
  const showDetails = !isSimpleEntry || detailsOpen || Boolean(settings && entryType === "支出" && !categoryValue);
  const dateSummary = transactionDate === today ? "今天" : `${Number(transactionDate.slice(5, 7))} 月 ${Number(transactionDate.slice(8, 10))} 日`;
  const detailsSummary = [categoryName ?? "未分類", entryType === "支出" ? paymentSummary : null, dateSummary].filter(Boolean).join("・");
  const dateField = <DatePickerInput className="entry-transaction-date" label="日期" aria-label="日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} value={transactionDate} valueFormat="YYYY年M月D日" onChange={(value) => value && setTransactionDate(value)} required />;
  return <div className="sheet-backdrop entry-backdrop" hidden={!open} onClick={dismiss}>
    <section ref={sheetRef} className="mobile-sheet entry-sheet" role="dialog" aria-modal="true" aria-label="記一筆" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
      <form ref={formRef} onSubmit={save}>
      <div className="entry-sheet-scroll">
        <h2>記一筆</h2>
        {/* 往來入口已隱藏：一般只能記支出與收入；只有從往來款頁（網址仍可開）帶入借款時才顯示完整類型。 */}
        <div className="entry-type-tabs" role="tablist" aria-label="記帳類型">{(isSimpleEntry ? ["支出", "收入"] : ["支出", "收入", "借款", "代墊"]).map((type) => <Button key={type} type="button" role="tab" size="xs" aria-selected={entryType === type} variant={entryType === type ? "filled" : "subtle"} onClick={() => onEntryTypeChange(type)}>{type}</Button>)}</div>
        {entryType === "代墊" && <SegmentedControl className="entry-type-tabs" fullWidth aria-label="代墊類型" value={advanceType} onChange={onAdvanceTypeChange} data={["我先付款", "別人替我付"]} />}
        {entryType === "借款" && <section className="entry-section"><h3>往來</h3><SegmentedControl fullWidth aria-label="借款方向" value={debtDirection} onChange={(value) => onDebtDirectionChange(value as typeof debtDirection)} data={[{ value: "lent", label: "借給別人" }, { value: "borrowed", label: "向別人借" }]} /><CounterpartyField {...counterparties} label="對象" autoFocusField /><DatePickerInput label="到期日" clearable value={dueDate || null} valueFormat="YYYY年M月D日" onChange={(value) => setDueDate(value ?? "")} /><input type="hidden" name="dueOn" value={dueDate} readOnly /></section>}
        <section className="entry-section">{!isSimpleEntry && <h3>基本</h3>}<TextInput name="title" label={entryType === "借款" ? "備註（選填）" : "項目"} aria-label={entryType === "借款" ? "備註" : "項目"} required={entryType !== "借款"} maxLength={entryType === "借款" ? 200 : 120} data-autofocus={entryType === "借款" ? undefined : true} />{isSimpleEntry && <TextInput name="merchant" label="商家（選填）" aria-label="商家" maxLength={120} />}<AmountInput name="amount" label={entryType === "代墊" && advanceType === "我先付款" ? "付款合計（元）" : "金額（元）"} aria-label={entryType === "代墊" && advanceType === "我先付款" ? "付款合計（元）" : "金額（元）"} {...amountFieldProps("amount", 1)} onChange={(value) => { revalidateAmount("amount", 1, value); if (entryType === "代墊" && advanceType === "我先付款") updateSplitAmount("total", value); }} />{!isSimpleEntry && dateField}<input type="hidden" name="transactionDate" value={transactionDate} readOnly /></section>
        {isSimpleEntry && <button type="button" className="entry-defaults" aria-expanded={showDetails} aria-controls="entry-details" aria-label={`更改分類、付款方式、付款來源與日期：${detailsSummary}`} onClick={() => setDetailsOpen(!showDetails)}><span>{settings ? detailsSummary : "正在載入預設值…"}</span><span className="entry-defaults-action">{showDetails ? "收合" : "更改"}</span></button>}
        {entryType !== "借款" && !(entryType === "代墊" && advanceType === "別人替我付") && <section className="entry-section" id="entry-details" hidden={!showDetails}>
          {!isSimpleEntry && <h3>分類與付款</h3>}
          {isSimpleEntry && dateField}
          <CategoryPicker name="categoryId" categories={activeCategories} value={categoryValue} onChange={chooseCategory} />
          {entryType !== "收入" && <>
            <Select name="paymentSourceId" label="付款來源" aria-label="付款來源" value={sourceValue} onChange={setSourceChoice} allowDeselect={false} placeholder="選擇付款來源" data={activeSources.map((source) => ({ value: source.paymentSourceId, label: source.name }))} />
            <Select name="paymentMethod" label="付款方式" aria-label="付款方式" value={methodValue} onChange={(value) => { if (value) setMethodChoice(value); }} allowDeselect={false} data={paymentMethods} />
          </>}
        </section>}
        {entryType === "代墊" && advanceType === "我先付款" && <section className="entry-section"><h3>分攤</h3><AmountInput name="selfShare" label="自己分攤（元）" aria-label="自己分攤（元）" defaultValue={0} {...amountFieldProps("selfShare", 0)} onChange={(value) => { revalidateAmount("selfShare", 0, value); updateSplitAmount("self", value); }} />{Array.from({ length: shareRowCount }, (_, index) => <div className="split-share-row" key={index}><CounterpartyField {...counterparties} ariaLabel={`對象 ${index + 1}`} /><AmountInput name="shareAmount" aria-label={`分攤金額 ${index + 1}`} placeholder="分攤金額" {...amountFieldProps(`share-${index}`, 1)} onChange={(value) => { revalidateAmount(`share-${index}`, 1, value); updateSplitAmount(index, value); }} /></div>)}<Button type="button" variant="default" onClick={() => { splitAmounts.current.shares.push(0); setShareRowCount((count) => count + 1); }}>新增對象</Button><p ref={splitHint}>還差 0</p></section>}
        {entryType === "代墊" && advanceType === "別人替我付" && <section className="entry-section"><h3>往來</h3><CounterpartyField {...counterparties} label="代付對象" /></section>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="entry-sheet-actions"><Button type="button" variant="default" onClick={onCancel}>取消</Button><Button type="submit" loading={busy} disabled={!settings}>{busy ? "儲存中…" : "儲存"}</Button></footer>
      </form>
    </section>
  </div>;
}

