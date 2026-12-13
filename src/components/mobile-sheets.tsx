"use client";

import { GuardedLink as Link } from "@/components/navigation-guard";
import { requestAnalysisRestart } from "@/lib/analysis-restart";
import { useEffect, useLayoutEffect, useState } from "react";
import { Button, Drawer, Modal, NavLink, SegmentedControl, Select, Tabs, Textarea, TextInput } from "@mantine/core";
import { AmountInput } from "@/components/amount-input";
import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/lib/use-ledger-form";
import { amountRule } from "@/components/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/components/form-number-field";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";
import { CounterpartyField, useCounterparties } from "@/components/counterparty-field";
import { counterpartyFromValue, emptyCounterparty, type CounterpartyValue } from "@/lib/counterparty-choice";
import { paymentMethodHint, paymentMethodLabel, paymentMethodOptions, paymentSourceHint, suggestedPaymentMethod } from "@/lib/payment-methods";
import { categorySelectData } from "@/lib/categories";
import { CategoryTiles } from "./category-tiles";
import { money, taipeiToday } from "@/lib/format";

type EntrySettings = Schemas["Settings"];
export type SavedEntry = { title: string; amount: number };

/** 手機的「更多」：Mantine Drawer 從底部升起，停在底部導覽上方（導覽列仍可點，再按一次「更多」就收起）。 */
export function MoreSheet({ opened, month, pathname, readOnly = false, onClose }: { opened: boolean; month: string; pathname: string; readOnly?: boolean; onClose: () => void }) {
  const items = [
    ["預算", `/budgets/${month}`], ["固定與分期", "/scheduled"],
    // 查看對方帳本時只列開放的頁面。
    ...(readOnly ? [] : [["旅行", "/trips"], ["帳單對帳", "/reconcile"], ["設定", "/settings"]]),
  ];

  return <Drawer.Root opened={opened} onClose={onClose} position="bottom" size="auto" zIndex={35} classNames={{ root: "more-drawer", overlay: "sheet-overlay", inner: "more-drawer-inner", content: "mobile-sheet more-sheet" }}>
    <Drawer.Overlay />
    <Drawer.Content aria-label="更多">
      <h2>更多</h2>
      <nav aria-label="更多頁面">{items.map(([label, href]) => {
        const route = href.startsWith("/budgets/") ? "/budgets" : href;
        const current = pathname === route || pathname.startsWith(`${route}/`) || (route === "/settings" && pathname.startsWith("/import"));
        return <NavLink key={href} component={Link} href={href} label={label} active={current} aria-current={current ? "page" : undefined} rightSection={current ? <span className="more-current-note">目前頁面</span> : undefined} onNavigate={() => { if (href === "/analysis") requestAnalysisRestart(); onClose(); }} />;
      })}</nav>
      <Button type="button" variant="default" onClick={onClose}>關閉</Button>
    </Drawer.Content>
  </Drawer.Root>;
}

type ShareRow = { counterparty: CounterpartyValue; amount: number | string };
type EntryValues = { title: string; merchant: string; note: string; amount: number | string; counterparty: CounterpartyValue; selfShare: number | string; shares: ShareRow[] };
const emptyShare = (): ShareRow => ({ counterparty: emptyCounterparty(), amount: "" });
const counterpartyRequired = (value: CounterpartyValue) => value.text.trim() ? null : "請輸入對象。";
const numberOrZero = (value: unknown) => Number(value) || 0;

export function EntrySheet({
  open, initialDate, entryType, onEntryTypeChange, advanceType, onAdvanceTypeChange, debtDirection, onDebtDirectionChange, onDismiss, onCancel, onSaved, onSavedAndNext,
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
  /** 按「存並記下一筆」存好一筆、表單留著時呼叫（頁面要重新整理數字，但不關表單）。 */
  onSavedAndNext: (entry: SavedEntry) => void;
}) {
  const saveKey = useIdempotencyKey();
  const isSimpleEntry = entryType === "支出" || entryType === "收入";
  const isSplit = entryType === "代墊" && advanceType === "我先付款";
  const needsCounterparty = entryType === "借款" || (entryType === "代墊" && advanceType === "別人替我付");
  // 以畫面上的原文驗證（F01）；項目、對象的必填由這裡檢查，錯誤顯示在欄位下方。規則依目前的類型決定。
  const form = useLedgerForm<EntryValues>({
    initialValues: { title: "", merchant: "", note: "", amount: "", counterparty: emptyCounterparty(), selfShare: 0, shares: [emptyShare()] },
    validate: {
      title: (value) => entryType === "借款" ? null : isNotEmpty("請輸入項目。")(value.trim()),
      amount: ruleValidator(amountRule(1)),
      counterparty: (value) => needsCounterparty ? counterpartyRequired(value) : null,
      selfShare: (value) => isSplit ? ruleValidator(amountRule(0))(value) : null,
      shares: {
        counterparty: (value) => isSplit ? counterpartyRequired(value) : null,
        amount: (value) => isSplit ? ruleValidator(amountRule(1))(value) : null,
      },
    },
    // 「還差／超出」跟著金額即時更新。
    onValuesChange: (values) => setSplitDifference(numberOrZero(values.amount) - numberOrZero(values.selfShare) - values.shares.reduce((sum, share) => sum + numberOrZero(share.amount), 0)),
  });
  const [splitDifference, setSplitDifference] = useState(0);
  const shareRows = form.getValues().shares;
  // 依畫面順序：哪些欄位會出現，決定送出失敗時聚焦誰。
  const fieldsInOrder = [
    ...(entryType === "借款" ? ["counterparty", "title"] : ["title"]),
    "amount",
    ...(isSplit ? ["selfShare", ...shareRows.flatMap((_, index) => [`shares.${index}.counterparty`, `shares.${index}.amount`])] : []),
    ...(entryType === "代墊" && advanceType === "別人替我付" ? ["counterparty"] : []),
  ];

  // 「存並記下一筆」（2026-12-13）：存完不關，只清空項目與商家，其餘欄位留著接著記。
  // 存過一筆後「取消」改成「完成」，關閉時不留草稿：已存的都存好了，填一半的下一筆不保留。
  const [continued, setContinued] = useState(false);
  const [savedNotice, setSavedNotice] = useState("");

  // Esc 或點背景可能是誤觸，有輸入內容時要留著；按「取消」才是真的不要。
  function dismiss() {
    if (continued) { onCancel(); return; }
    const values = form.getValues();
    const filled = (value: unknown) => String(value ?? "").trim() !== "";
    const hasInput = filled(values.title) || filled(values.merchant) || filled(values.note) || filled(values.amount) || filled(values.counterparty.text)
      || values.shares.some((share) => filled(share.counterparty.text) || filled(share.amount));
    onDismiss(hasInput);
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
  const [settings, setSettings] = useState<EntrySettings | null>(null);
  const [error, setError] = useState("");
  const counterparties = useCounterparties();
  const today = taipeiToday();
  const [transactionDate, setTransactionDate] = useState(initialDate?.date ?? today);
  const [appliedDateId, setAppliedDateId] = useState(initialDate?.id);
  if (initialDate && initialDate.id !== appliedDateId) {
    setAppliedDateId(initialDate.id);
    setTransactionDate(initialDate.date);
  }
  const [dueDate, setDueDate] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  // 使用者的選擇和預設值分開存：沒選過時畫面上的值由預設值補上，設定較晚載入也不會把預設值當成使用者選的。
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

  async function save(values: EntryValues, andNext = false) {
    if (form.submitting) return;
    const next = andNext && isSimpleEntry;
    setError(""); setSavedNotice("");
    const title = values.title.trim();
    const amount = ruleValue(amountRule(1), values.amount);
    const categoryId = categoryValue ?? undefined;
    // 收入沒有付款欄位：和原本一樣送現金、不帶付款來源。
    const paymentMethod = entryType === "收入" ? "cash" : methodValue ?? "cash";
    const paymentSourceId = entryType === "收入" ? undefined : sourceValue ?? undefined;
    let endpoint = "/api/v1/transactions";
    let body: Record<string, unknown> = {
      kind: entryType === "支出" ? "expense" : "income", title, amount, transactionDate,
      merchant: values.merchant.trim() || undefined,
      note: values.note.trim() || undefined,
      categoryId, paymentMethod, paymentSourceId,
    };
    if (entryType === "借款") {
      endpoint = "/api/v1/debts";
      body = { counterparty: counterpartyFromValue(counterparties.items, values.counterparty), direction: debtDirection, originalAmount: amount, occurredOn: transactionDate, dueOn: dueDate || undefined, description: title || undefined };
    } else if (isSplit) {
      endpoint = "/api/v1/split-payments";
      body = {
        title, paymentTotal: amount, selfShare: ruleValue(amountRule(0), values.selfShare),
        shares: values.shares.map((share) => ({ counterparty: counterpartyFromValue(counterparties.items, share.counterparty), amount: ruleValue(amountRule(1), share.amount) })),
        transactionDate, categoryId, paymentMethod, paymentSourceId,
      };
    } else if (entryType === "代墊") {
      endpoint = "/api/v1/paid-by-other";
      body = { title, amount, transactionDate, payer: counterpartyFromValue(counterparties.items, values.counterparty) };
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
    if (!response.ok) { setError(result?.error?.message ?? "儲存失敗，請檢查資料後重試"); return; }
    window.dispatchEvent(new Event("ledger:updated"));
    const entry = { title: title || values.counterparty.text.trim(), amount };
    if (next) {
      // 同樣內容再存一次是新的一筆，不是重送。
      saveKey.clear();
      form.setFieldValue("title", "");
      form.setFieldValue("merchant", "");
      form.resetTouched();
      setContinued(true);
      setSavedNotice(`已儲存「${entry.title}」${money(amount)}`);
      onSavedAndNext(entry);
      window.setTimeout(() => form.getInputNode("title")?.focus());
      return;
    }
    onSaved(entry);
  }

  // 沒有預設分類時支出存不了，摘要藏不住這個選擇，直接展開。
  const showDetails = !isSimpleEntry || detailsOpen || Boolean(settings && entryType === "支出" && !categoryValue);
  const dateSummary = transactionDate === today ? "今天" : `${Number(transactionDate.slice(5, 7))} 月 ${Number(transactionDate.slice(8, 10))} 日`;
  const detailsSummary = [categoryName ?? "未分類", entryType === "支出" ? paymentSummary : null, dateSummary].filter(Boolean).join("・");
  const dateField = <DatePickerInput className="entry-transaction-date" name="transactionDate" label="日期" aria-label="日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} value={transactionDate} valueFormat="YYYY年M月D日" onChange={(value) => value && setTransactionDate(value)} withAsterisk />;
  const amountLabel = isSplit ? "付款合計（元）" : "金額（元）";
  const focusFirstError = (errors: Record<string, unknown>) => { const first = fieldsInOrder.find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); };
  const counterpartyProps = (path: string) => ({ ...counterparties, ...form.getInputProps(path) });
  // Mantine Modal：Esc、點背景都走 dismiss（有輸入就留草稿）。keepMounted 讓關掉後草稿還在。手機貼底、桌機置中由 CSS 決定。
  return <Modal.Root opened={open} onClose={dismiss} keepMounted returnFocus={false} size={560} centered classNames={{ inner: "entry-sheet-inner", overlay: "sheet-overlay", content: "entry-sheet" }}>
    <Modal.Overlay />
    <Modal.Content aria-label="記一筆">
      <form noValidate onSubmit={form.onSubmit((values) => save(values), focusFirstError)}>
      <div className="entry-sheet-scroll">
        <h2>記一筆</h2>
        {/* 往來入口已隱藏：一般只能記支出與收入；只有從往來款頁（網址仍可開）帶入借款時才顯示完整類型。 */}
        <Tabs value={entryType} onChange={(type) => { if (type) onEntryTypeChange(type); }} variant="pills">
          <Tabs.List className="entry-type-tabs" aria-label="記帳類型" grow>{(isSimpleEntry ? ["支出", "收入"] : ["支出", "收入", "借款", "代墊"]).map((type) => <Tabs.Tab key={type} value={type}>{type}</Tabs.Tab>)}</Tabs.List>
        </Tabs>
        {entryType === "代墊" && <SegmentedControl className="entry-type-tabs" fullWidth aria-label="代墊類型" value={advanceType} onChange={onAdvanceTypeChange} data={["我先付款", "別人替我付"]} />}
        {entryType === "借款" && <section className="entry-section"><h3>往來</h3><SegmentedControl fullWidth aria-label="借款方向" value={debtDirection} onChange={(value) => onDebtDirectionChange(value as typeof debtDirection)} data={[{ value: "lent", label: "借給別人" }, { value: "borrowed", label: "向別人借" }]} /><CounterpartyField key={form.key("counterparty")} label="對象" autoFocusField {...counterpartyProps("counterparty")} /><DatePickerInput name="dueOn" label="到期日" clearable value={dueDate || null} valueFormat="YYYY年M月D日" onChange={(value) => setDueDate(value ?? "")} /></section>}
        <section className="entry-section">{!isSimpleEntry && <h3>基本</h3>}<TextInput name="title" label={entryType === "借款" ? "備註（選填）" : "項目"} aria-label={entryType === "借款" ? "備註" : "項目"} withAsterisk={entryType !== "借款"} maxLength={entryType === "借款" ? 200 : 120} data-autofocus={entryType === "借款" ? undefined : true} key={form.key("title")} {...form.getInputProps("title")} />{isSimpleEntry && <TextInput name="merchant" label="商家（選填）" aria-label="商家" maxLength={120} key={form.key("merchant")} {...form.getInputProps("merchant")} />}{isSimpleEntry && <Textarea name="note" label="備註（選填）" aria-label="備註" placeholder="細項一行一項" autosize minRows={1} maxRows={6} maxLength={500} key={form.key("note")} {...form.getInputProps("note")} />}<AmountInput name="amount" label={amountLabel} aria-label={amountLabel} key={form.key("amount")} {...numberFieldProps(form, "amount")} />{!isSimpleEntry && dateField}</section>
        {entryType !== "借款" && !(entryType === "代墊" && advanceType === "別人替我付") && <CategoryTiles categories={activeCategories} value={categoryValue} onChange={chooseCategory} kind={categoryKind} />}
        {isSimpleEntry && <button type="button" className="entry-defaults" aria-expanded={showDetails} aria-controls="entry-details" aria-label={`更改分類、付款方式、付款來源與日期：${detailsSummary}`} onClick={() => setDetailsOpen(!showDetails)}><span>{settings ? detailsSummary : "正在載入預設值…"}</span><span className="entry-defaults-action">{showDetails ? "收合" : "更改"}</span></button>}
        {entryType !== "借款" && !(entryType === "代墊" && advanceType === "別人替我付") && <section className="entry-section" id="entry-details" hidden={!showDetails}>
          {!isSimpleEntry && <h3>分類與付款</h3>}
          {isSimpleEntry && dateField}
          {entryType !== "收入" && <>
            <Select name="paymentSourceId" label="付款來源" aria-label="付款來源" description={paymentSourceHint} value={sourceValue} onChange={setSourceChoice} allowDeselect={false} placeholder="選擇付款來源" data={activeSources.map((source) => ({ value: source.paymentSourceId, label: source.name }))} />
            <Select name="paymentMethod" label="付款方式" aria-label="付款方式" description={paymentMethodHint} value={methodValue} onChange={(value) => { if (value) setMethodChoice(value); }} allowDeselect={false} data={paymentMethodOptions(settings?.paymentMethodOrder)} />
          </>}
        </section>}
        {isSplit && <section className="entry-section"><h3>分攤</h3><AmountInput name="selfShare" label="自己分攤（元）" aria-label="自己分攤（元）" key={form.key("selfShare")} {...numberFieldProps(form, "selfShare")} />{shareRows.map((_, index) => <div className="split-share-row" key={form.key(`shares.${index}`)}><CounterpartyField key={form.key(`shares.${index}.counterparty`)} ariaLabel={`對象 ${index + 1}`} {...counterpartyProps(`shares.${index}.counterparty`)} /><AmountInput name="shareAmount" aria-label={`分攤金額 ${index + 1}`} placeholder="分攤金額" key={form.key(`shares.${index}.amount`)} {...numberFieldProps(form, `shares.${index}.amount`)} /></div>)}<Button type="button" variant="default" onClick={() => form.insertListItem("shares", emptyShare())}>新增對象</Button><p>{splitDifference >= 0 ? `還差 ${money(splitDifference)}` : `超出 ${money(splitDifference)}`}</p></section>}
        {entryType === "代墊" && advanceType === "別人替我付" && <section className="entry-section"><h3>往來</h3><CounterpartyField key={form.key("counterparty")} label="代付對象" {...counterpartyProps("counterparty")} /></section>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {savedNotice && !error && <p className="form-success entry-saved-notice" role="status">{savedNotice}</p>}
      <footer className="entry-sheet-actions"><Button type="button" variant="default" onClick={onCancel}>{continued ? "完成" : "取消"}</Button>{isSimpleEntry && <Button type="button" variant="light" className="entry-save-next" disabled={!settings || form.submitting} onClick={() => form.onSubmit((values) => save(values, true), focusFirstError)()}>存並記下一筆</Button>}<Button type="submit" loading={form.submitting} disabled={!settings}>{form.submitting ? "儲存中…" : "儲存"}</Button></footer>
      </form>
    </Modal.Content>
  </Modal.Root>;
}
