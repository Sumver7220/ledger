"use client";

import { checkAmount } from "@/shared/ui/amount-text";
import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import { amountRule } from "@/shared/ui/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/shared/ui/form-number-field";
import { Button } from "@mantine/core";
import { AmountInput } from "@/shared/ui/amount-input";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { money, taipeiToday } from "@/shared/ui/format";
import { counterpartyLabel } from "@/features/debts/ui/debt-labels";

type Transaction = Schemas["Transaction"];
type Refund = Transaction["refunds"][number];
type RefundValues = { refundDate: string; amount: number | string; selfAmount: number | string; shares: Record<string, number | string> };
export type RefundInput = { refundDate: string; amount: number; selfAmount: number; allocations: number[] };

/** 記退款／修改退款（@mantine/form）：每次打開都重新掛載。新增從空白開始，避免預填 0 後被當成金額。 */
export function RefundEditor({ transaction, refund, busy, onSave, onCancel }: {
  transaction: Transaction;
  refund: Refund | null;
  busy: boolean;
  onSave: (input: RefundInput) => void;
  onCancel: () => void;
}) {
  const isSplit = transaction.kind === "split_payment";
  const form = useLedgerForm<RefundValues>({
    mode: "controlled",
    initialValues: {
      refundDate: refund?.refundDate ?? taipeiToday(),
      amount: refund?.amount ?? "",
      selfAmount: refund?.selfAmount ?? 0,
      shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, refund?.allocations.find((item) => item.debtId === share.debtId)?.amount ?? 0])),
    },
    validate: {
      amount: ruleValidator(amountRule(1)),
      selfAmount: (value) => isSplit ? ruleValidator(amountRule(0))(value) : null,
      shares: Object.fromEntries(transaction.shares.map((share) => [share.debtId, (value: unknown) => isSplit ? ruleValidator(amountRule(0))(value) : null])),
    },
  });
  const fieldsInOrder = ["amount", ...(isSplit ? ["selfAmount", ...transaction.shares.map((share) => `shares.${share.debtId}`)] : [])];
  return <form className="form-stack" aria-label={refund ? "修改退款" : "記退款"} noValidate onSubmit={form.onSubmit(
    (values) => {
      const amount = ruleValue(amountRule(1), values.amount);
      onSave({
        refundDate: values.refundDate, amount,
        selfAmount: isSplit ? ruleValue(amountRule(0), values.selfAmount) : amount,
        allocations: isSplit ? transaction.shares.map((share) => ruleValue(amountRule(0), values.shares[share.debtId])) : [],
      });
    },
    (errors) => { const first = fieldsInOrder.find((path) => errors[path]); if (first) form.getInputNode(first)?.focus(); },
  )}>
    <DatePickerInput label="退款日期" aria-label="退款日期" valueFormat="YYYY年M月D日" {...form.getInputProps("refundDate")} />
    <AmountInput label="退款金額" aria-label="退款金額" {...numberFieldProps(form, "amount")} />
    {isSplit && <>
      <AmountInput label="自己分得" aria-label="自己分得" {...numberFieldProps(form, "selfAmount")} />
      {transaction.shares.map((share) => <AmountInput key={share.debtId} label={`${counterpartyLabel(share.counterparty)} 分得`} aria-label={`${counterpartyLabel(share.counterparty)} 分得`} {...numberFieldProps(form, `shares.${share.debtId}`)} />)}
      {!refund && transaction.shares.map((share) => {
        const allocated = checkAmount(form.values.shares[share.debtId] ?? 0, { min: 0 });
        const overpaid = allocated.ok ? Math.max(0, allocated.value - share.remainingAmount) : 0;
        return overpaid > 0 ? <p key={`preview-${share.debtId}`}>將新增退款應退還 {money(overpaid)} 給{counterpartyLabel(share.counterparty)}</p> : null;
      })}
    </>}
    <div className="transaction-edit-actions">
      <Button type="submit" loading={busy}>{refund ? "儲存修改" : isSplit ? "儲存" : "記退款"}</Button>
      <Button type="button" variant="default" disabled={busy} onClick={onCancel}>取消</Button>
    </div>
  </form>;
}
