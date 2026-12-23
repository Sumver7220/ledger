"use client";

import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import { amountRule } from "@/shared/ui/use-number-field";
import { numberFieldProps, ruleValidator } from "@/shared/ui/form-number-field";
import { Button, Select, Textarea, TextInput } from "@mantine/core";
import { AmountInput } from "@/shared/ui/amount-input";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { paymentMethods } from "@/shared/domain/payment-methods";
import { withAmountInput, type DetailsDraft } from "./transaction-draft";
import { categoryPath } from "@/shared/ui/categories";
import { CategoryTiles } from "@/shared/ui/category-tiles";

type Transaction = Schemas["Transaction"];
type Draft = DetailsDraft;

// 兩層分類的候選：同一種收支的分類。設定還沒載入或找不到目前的分類時，仍要看得出原本選了什麼。
function pickerCategories(transaction: Transaction, settings: Schemas["Settings"] | null): Schemas["Category"][] {
  const all = (settings?.categories ?? []).filter((item) => item.kind === transaction.kind);
  const current = transaction.category;
  if (!current || all.some((item) => item.categoryId === current.categoryId)) return all;
  return [{ categoryId: current.categoryId, name: categoryPath(current), kind: current.kind, parentCategoryId: null, archived: current.archived, version: 1 }, ...all];
}

function sourceOptions(transaction: Transaction, settings: Schemas["Settings"] | null, draft: Draft) {
  const options = (settings?.paymentSources ?? []).filter((item) => !item.archived || item.paymentSourceId === draft.paymentSourceId).map((item) => ({ value: item.paymentSourceId, label: item.name }));
  const current = transaction.paymentSource;
  return current && !options.some((item) => item.value === current.paymentSourceId) ? [{ value: current.paymentSourceId, label: current.name }, ...options] : options;
}

type DetailsValues = { title: string; merchant: string; amount: number | string; transactionDate: string; categoryId: string | null; paymentMethod: string | null; paymentSourceId: string | null; note: string };

/**
 * 修改明細（@mantine/form，controlled）：每次輸入都回報給頁面，頁面據此判斷有沒有未存修改並寫入這個分頁的草稿。
 * 金額保留原文（F01）：只有改過金額才記下 amountText，合法時才更新 amount，草稿格式和原本一樣。
 */
export function DetailsEditor({ transaction, draft, settings, busy, errorNode, onChange, onSave, onCancel }: {
  transaction: Transaction;
  draft: Draft;
  settings: Schemas["Settings"] | null;
  busy: boolean;
  errorNode: React.ReactNode;
  onChange: (update: (current: Draft) => Draft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const form = useLedgerForm<DetailsValues>({
    mode: "controlled",
    initialValues: { title: draft.title, merchant: draft.merchant, amount: draft.amountText ?? draft.amount, transactionDate: draft.transactionDate, categoryId: draft.categoryId, paymentMethod: draft.paymentMethod, paymentSourceId: draft.paymentSourceId, note: draft.note },
    validate: {
      title: (value) => transaction.kind === "paid_by_other" ? null : isNotEmpty("請輸入項目。")(value.trim()),
      amount: ruleValidator(amountRule(1)),
    },
    onValuesChange: (values, previous) => onChange((current) => {
      const next = { ...current, title: values.title, merchant: values.merchant, transactionDate: values.transactionDate, categoryId: values.categoryId, paymentMethod: values.paymentMethod, paymentSourceId: values.paymentSourceId, note: values.note };
      return values.amount !== previous.amount ? withAmountInput(next, values.amount) : next;
    }),
  });
  const kind = transaction.kind;
  // 點儲存、按 Enter、先切換欄位再儲存都在這裡用原始輸入驗證；非法時不送 PATCH，也不關閉編輯。
  return <form className="form-stack" noValidate onSubmit={form.onSubmit(() => onSave(), (errors) => { const first = ["title", "amount"].find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); })}>
    {kind !== "paid_by_other" && <TextInput label="項目" aria-label="項目" withAsterisk maxLength={120} {...form.getInputProps("title")} />}
    {(kind === "income" || kind === "expense") && <TextInput label="商家" aria-label="商家" maxLength={120} {...form.getInputProps("merchant")} />}
    <AmountInput label="金額" aria-label="金額" {...numberFieldProps(form, "amount")} />
    {kind !== "paid_by_other" && <DatePickerInput label="日期" aria-label="日期" valueFormat="YYYY年M月D日" {...form.getInputProps("transactionDate")} />}
    {kind !== "paid_by_other" && <CategoryTiles categories={pickerCategories(transaction, settings)} value={form.values.categoryId} onChange={(value) => form.setFieldValue("categoryId", value)} kind={kind === "income" ? "income" : "expense"} />}
    {kind === "expense" && <Select label="付款方式" aria-label="付款方式" allowDeselect={false} data={paymentMethods} {...form.getInputProps("paymentMethod")} />}
    {kind === "expense" && <Select label="付款來源" aria-label="付款來源" allowDeselect={false} data={sourceOptions(transaction, settings, draft)} {...form.getInputProps("paymentSourceId")} />}
    <Textarea label="備註" aria-label="備註" autosize minRows={2} maxRows={6} maxLength={500} {...form.getInputProps("note")} />
    {errorNode}
    <div className="transaction-edit-actions"><Button type="submit" loading={busy}>儲存</Button><Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button></div>
  </form>;
}
