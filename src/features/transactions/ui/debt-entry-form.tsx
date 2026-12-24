"use client";

import { useImperativeHandle, useState, type Ref } from "react";
import { Button, SegmentedControl, Select, Tabs, TextInput } from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import { isNotEmpty } from "@mantine/form";
import { counterpartyFromValue, emptyCounterparty, type CounterpartyValue } from "@/features/debts/ui/counterparty-choice";
import { CounterpartyField, useCounterparties } from "@/features/debts/ui/counterparty-field";
import { paymentMethodHint, paymentSourceHint } from "@/shared/domain/payment-methods";
import { AmountInput } from "@/shared/ui/amount-input";
import { api, failureText } from "@/shared/ui/api";
import { CategoryTiles } from "@/shared/ui/category-tiles";
import { numberFieldProps, ruleValidator, ruleValue } from "@/shared/ui/form-number-field";
import { money } from "@/shared/ui/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/shared/ui/idempotency-key";
import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import { amountRule } from "@/shared/ui/use-number-field";
import type { EntryDraft, SavedEntry } from "./entry-types";
import { useEntryChoices } from "./use-entry-choices";
import type { EntrySettings } from "./use-entry-settings";

export type DebtDirection = "lent" | "borrowed";
type ShareRow = { counterparty: CounterpartyValue; amount: number | string };
type DebtValues = { title: string; amount: number | string; counterparty: CounterpartyValue; selfShare: number | string; shares: ShareRow[] };
const emptyShare = (): ShareRow => ({ counterparty: emptyCounterparty(), amount: "" });
const counterpartyRequired = (value: CounterpartyValue) => value.text.trim() ? null : "請輸入對象。";
const numberOrZero = (value: unknown) => Number(value) || 0;
const filled = (value: unknown) => String(value ?? "").trim() !== "";

/** 記借款與代墊。入口已隱藏，只有從往來款頁（網址仍可開）帶入借款時才會出現，版面維持原樣。 */
export function DebtEntryForm({ ref, settings, settingsFailed, date, onDateChange, entryType, onEntryTypeChange, advanceType, onAdvanceTypeChange, debtDirection, onDebtDirectionChange, onCancel, onSaved }: {
  ref: Ref<EntryDraft>;
  settings: EntrySettings | null;
  settingsFailed: boolean;
  date: string;
  onDateChange: (date: string) => void;
  entryType: string;
  onEntryTypeChange: (type: string) => void;
  advanceType: string;
  onAdvanceTypeChange: (type: string) => void;
  debtDirection: DebtDirection;
  onDebtDirectionChange: (direction: DebtDirection) => void;
  onCancel: () => void;
  onSaved: (entry: SavedEntry) => void;
}) {
  const saveKey = useIdempotencyKey();
  const isDebt = entryType === "借款";
  const isSplit = !isDebt && advanceType === "我先付款";
  // 以畫面上的原文驗證（F01）；項目、對象的必填由這裡檢查，錯誤顯示在欄位下方。規則依目前的類型決定。
  const form = useLedgerForm<DebtValues>({
    initialValues: { title: "", amount: "", counterparty: emptyCounterparty(), selfShare: 0, shares: [emptyShare()] },
    validate: {
      title: (value) => isDebt ? null : isNotEmpty("請輸入項目。")(value.trim()),
      amount: ruleValidator(amountRule(1)),
      counterparty: (value) => isSplit ? null : counterpartyRequired(value),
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
  const [error, setError] = useState("");
  const [dueDate, setDueDate] = useState("");
  const counterparties = useCounterparties();
  const choices = useEntryChoices(settings, "expense");
  const shareRows = form.getValues().shares;
  // 依畫面順序：哪些欄位會出現，決定送出失敗時聚焦誰。
  const fieldsInOrder = [
    ...(isDebt ? ["counterparty", "title"] : ["title"]),
    "amount",
    ...(isSplit ? ["selfShare", ...shareRows.flatMap((_, index) => [`shares.${index}.counterparty`, `shares.${index}.amount`])] : []),
    ...(!isDebt && !isSplit ? ["counterparty"] : []),
  ];
  useImperativeHandle(ref, () => ({
    hasInput: () => {
      const values = form.getValues();
      return filled(values.title) || filled(values.amount) || filled(values.counterparty.text) || values.shares.some((share) => filled(share.counterparty.text) || filled(share.amount));
    },
  }), [form]);

  async function save(values: DebtValues) {
    if (form.submitting) return;
    setError("");
    const title = values.title.trim();
    const amount = ruleValue(amountRule(1), values.amount);
    const counterparty = () => counterpartyFromValue(counterparties.items, values.counterparty);
    let endpoint = "/api/v1/paid-by-other";
    let body: Record<string, unknown> = {};
    if (isDebt) {
      endpoint = "/api/v1/debts";
      body = { counterparty: counterparty(), direction: debtDirection, originalAmount: amount, occurredOn: date, dueOn: dueDate || undefined, description: title || undefined };
    } else if (isSplit) {
      endpoint = "/api/v1/split-payments";
      body = {
        title, paymentTotal: amount, selfShare: ruleValue(amountRule(0), values.selfShare),
        shares: values.shares.map((share) => ({ counterparty: counterpartyFromValue(counterparties.items, share.counterparty), amount: ruleValue(amountRule(1), share.amount) })),
        transactionDate: date, categoryId: choices.categoryId ?? undefined, ...choices.payment,
      };
    } else {
      body = { title, amount, transactionDate: date, payer: counterparty() };
    }
    const payload = JSON.stringify(body);
    const result = await api(endpoint, { method: "POST", idempotencyKey: saveKey.keyFor(endpoint + payload), body: payload });
    if (!result.ok) { setError(failureText(result, "儲存失敗，請檢查資料後重試", CONNECTION_LOST_MESSAGE)); return; }
    window.dispatchEvent(new Event("ledger:updated"));
    onSaved({ title: title || values.counterparty.text.trim(), amount });
  }

  const amountLabel = isSplit ? "付款合計（元）" : "金額（元）";
  const alert = error || (settingsFailed && !settings ? "無法載入分類與付款來源，請重新開啟表單" : "");
  const focusFirstError = (errors: Record<string, unknown>) => { const first = fieldsInOrder.find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); };
  const counterpartyProps = (path: string) => ({ ...counterparties, ...form.getInputProps(path) });
  return <form noValidate onSubmit={form.onSubmit((values) => save(values), focusFirstError)}>
    <div className="entry-sheet-scroll">
      <h2>記一筆</h2>
      <Tabs value={entryType} onChange={(type) => { if (type) onEntryTypeChange(type); }} variant="pills">
        <Tabs.List className="entry-type-tabs" aria-label="記帳類型" grow>{["支出", "收入", "借款", "代墊"].map((type) => <Tabs.Tab key={type} value={type}>{type}</Tabs.Tab>)}</Tabs.List>
      </Tabs>
      {!isDebt && <SegmentedControl className="entry-type-tabs" fullWidth aria-label="代墊類型" value={advanceType} onChange={onAdvanceTypeChange} data={["我先付款", "別人替我付"]} />}
      {isDebt && <section className="entry-section">
        <h3>往來</h3>
        <SegmentedControl fullWidth aria-label="借款方向" value={debtDirection} onChange={(value) => onDebtDirectionChange(value as DebtDirection)} data={[{ value: "lent", label: "借給別人" }, { value: "borrowed", label: "向別人借" }]} />
        <CounterpartyField key={form.key("counterparty")} label="對象" autoFocusField {...counterpartyProps("counterparty")} />
        <DatePickerInput name="dueOn" label="到期日" clearable value={dueDate || null} valueFormat="YYYY年M月D日" onChange={(value) => setDueDate(value ?? "")} />
      </section>}
      <section className="entry-section">
        <h3>基本</h3>
        <TextInput name="title" label={isDebt ? "備註（選填）" : "項目"} aria-label={isDebt ? "備註" : "項目"} withAsterisk={!isDebt} maxLength={isDebt ? 200 : 120} data-autofocus={isDebt ? undefined : true} key={form.key("title")} {...form.getInputProps("title")} />
        <AmountInput name="amount" label={amountLabel} aria-label={amountLabel} key={form.key("amount")} {...numberFieldProps(form, "amount")} />
        <DatePickerInput className="entry-transaction-date" name="transactionDate" label="日期" aria-label="日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} value={date} valueFormat="YYYY年M月D日" onChange={(value) => value && onDateChange(value)} withAsterisk />
      </section>
      {isSplit && <>
        <CategoryTiles categories={choices.categories} value={choices.categoryId} onChange={choices.chooseCategory} />
        <section className="entry-section">
          <h3>分類與付款</h3>
          <Select name="paymentSourceId" label="付款來源" aria-label="付款來源" description={paymentSourceHint} value={choices.sourceId} onChange={choices.chooseSource} allowDeselect={false} placeholder="選擇付款來源" data={choices.sourceOptions} />
          <Select name="paymentMethod" label="付款方式" aria-label="付款方式" description={paymentMethodHint} value={choices.method} onChange={choices.chooseMethod} allowDeselect={false} data={choices.methodOptions} />
        </section>
        <section className="entry-section">
          <h3>分攤</h3>
          <AmountInput name="selfShare" label="自己分攤（元）" aria-label="自己分攤（元）" key={form.key("selfShare")} {...numberFieldProps(form, "selfShare")} />
          {shareRows.map((_, index) => <div className="split-share-row" key={form.key(`shares.${index}`)}>
            <CounterpartyField key={form.key(`shares.${index}.counterparty`)} ariaLabel={`對象 ${index + 1}`} {...counterpartyProps(`shares.${index}.counterparty`)} />
            <AmountInput name="shareAmount" aria-label={`分攤金額 ${index + 1}`} placeholder="分攤金額" key={form.key(`shares.${index}.amount`)} {...numberFieldProps(form, `shares.${index}.amount`)} />
          </div>)}
          <Button type="button" variant="default" onClick={() => form.insertListItem("shares", emptyShare())}>新增對象</Button>
          <p>{splitDifference >= 0 ? `還差 ${money(splitDifference)}` : `超出 ${money(splitDifference)}`}</p>
        </section>
      </>}
      {!isDebt && !isSplit && <section className="entry-section"><h3>往來</h3><CounterpartyField key={form.key("counterparty")} label="代付對象" {...counterpartyProps("counterparty")} /></section>}
    </div>
    {alert && <p className="form-error" role="alert">{alert}</p>}
    <footer className="entry-sheet-actions">
      <Button type="button" variant="default" onClick={onCancel}>取消</Button>
      <Button type="submit" loading={form.submitting} disabled={!settings}>{form.submitting ? "儲存中…" : "儲存"}</Button>
    </footer>
  </form>;
}
