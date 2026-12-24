"use client";

import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import { amountRule } from "@/shared/ui/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/shared/ui/form-number-field";
import { Button } from "@mantine/core";
import { AmountInput } from "@/shared/ui/amount-input";
import type { Schemas } from "@/contracts";
import { counterpartyLabel } from "@/features/debts/ui/debt-labels";

type Transaction = Schemas["Transaction"];
type SharesValues = { selfShare: number | string; shares: Record<string, number | string> };

/** 修改分攤（@mantine/form，controlled）：每次輸入都回報給頁面存成草稿；送出時只把已通過驗證的數字交給頁面。 */
export function SharesEditor({ transaction, formId, selfShare, shareAmounts, busy, onChange, onSave, onCancel }: {
  transaction: Transaction;
  formId: string;
  selfShare: number | string;
  shareAmounts: Record<string, number | string>;
  busy: boolean;
  onChange: (selfShare: number | string, amounts: Record<string, number | string>) => void;
  onSave: (selfShare: number, shares: number[]) => void;
  onCancel: () => void;
}) {
  const form = useLedgerForm<SharesValues>({
    mode: "controlled",
    initialValues: { selfShare, shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, shareAmounts[share.debtId] ?? share.amount])) },
    validate: {
      selfShare: ruleValidator(amountRule(0)),
      shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, ruleValidator(amountRule(1))])),
    },
    onValuesChange: (values) => onChange(values.selfShare, values.shares),
  });
  const fieldsInOrder = ["selfShare", ...transaction.shares.map((share) => `shares.${share.debtId}`)];
  return <form id={formId} className="form-stack" noValidate onSubmit={form.onSubmit(
    (values) => onSave(ruleValue(amountRule(0), values.selfShare), transaction.shares.map((share) => ruleValue(amountRule(1), values.shares[share.debtId]))),
    (errors) => { const first = fieldsInOrder.find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); },
  )}>
    <AmountInput label="自己分攤" aria-label="自己分攤" {...numberFieldProps(form, "selfShare")} />
    {transaction.shares.map((share) => <AmountInput key={share.debtId} label={counterpartyLabel(share.counterparty)} aria-label={`${counterpartyLabel(share.counterparty)} 分攤`} {...numberFieldProps(form, `shares.${share.debtId}`)} />)}
    <div className="transaction-edit-actions"><Button type="submit" loading={busy}>儲存</Button><Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button></div>
  </form>;
}
