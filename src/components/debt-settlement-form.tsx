"use client";

import { useState } from "react";
import { Button } from "@mantine/core";
import { useForm } from "@mantine/form";
import { AmountInput } from "@/components/amount-input";
import { amountRule } from "@/components/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/components/form-number-field";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { ntd, taipeiToday } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";

export function SettlementForm({ debtId, verb, remaining, onSaved, onCancel }: {
  debtId: string;
  verb: string;
  remaining: number;
  onSaved: (detail: Schemas["DebtDetail"], amount: number) => void | Promise<void>;
  onCancel: () => void;
}) {
  const saveKey = useIdempotencyKey();
  const form = useForm({
    mode: "uncontrolled",
    initialValues: { amount: "" as number | string, settledOn: taipeiToday() },
    validate: { amount: ruleValidator(amountRule(1)) },
  });
  const [error, setError] = useState("");

  async function submit(values: typeof form.values) {
    if (form.submitting) return;
    const amount = ruleValue(amountRule(1), values.amount);
    setError("");
    const endpoint = `/api/v1/debts/${debtId}/settlements`;
    const payload = JSON.stringify({ amount, settledOn: values.settledOn });
    const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": saveKey.keyFor(endpoint + payload) }, body: payload }).catch(() => null);
    if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
    const result = await response.json().catch(() => null);
    if (!response.ok) { setError(result?.error?.message ?? "目前無法登記，請稍後再試。"); return; }
    saveKey.clear();
    await onSaved(result, amount);
  }

  // 金額超過剩餘時要看到伺服器的說明，所以這裡不設上限，以免輸入被悄悄改小。
  return <form className="settlement-form" role="region" aria-label="結清" noValidate onSubmit={form.onSubmit(submit, () => form.getInputNode("amount")?.focus())}>
    <div className="settlement-form-fields">
      <AmountInput name="amount" label={`${verb}金額`} autoFocus key={form.key("amount")} {...numberFieldProps(form, "amount")} />
      <DatePickerInput label="日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} valueFormat="YYYY年M月D日" withAsterisk key={form.key("settledOn")} {...form.getInputProps("settledOn")} />
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="settlement-form-actions">
      <Button type="button" variant="subtle" color="ledger" onClick={() => { form.setFieldValue("amount", remaining); form.clearFieldError("amount"); }}>全部 {ntd(remaining)}</Button>
      <span>
        <Button type="button" variant="default" onClick={onCancel}>取消</Button>
        <Button type="submit" loading={form.submitting}>儲存</Button>
      </span>
    </div>
  </form>;
}
