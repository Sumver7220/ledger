"use client";

import { FormEvent, useState } from "react";
import { Button } from "@mantine/core";
import { AmountInput } from "@/components/amount-input";
import { amountRule, useNumberField } from "@/components/use-number-field";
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
  const amount = useNumberField("", amountRule(1));
  const [settledOn, setSettledOn] = useState(taipeiToday);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const value = amount.validate();
    if (value === null) return;
    setBusy(true);
    setError("");
    const endpoint = `/api/v1/debts/${debtId}/settlements`;
    const payload = JSON.stringify({ amount: value, settledOn });
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": saveKey.keyFor(endpoint + payload) }, body: payload }).catch(() => null);
      if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
      const result = await response.json().catch(() => null);
      if (!response.ok) { setError(result?.error?.message ?? "目前無法登記，請稍後再試。"); return; }
      saveKey.clear();
      await onSaved(result, value);
    } finally {
      setBusy(false);
    }
  }

  // 金額超過剩餘時要看到伺服器的說明，所以這裡不設上限，以免輸入被悄悄改小。
  return <form className="settlement-form" role="region" aria-label="結清" onSubmit={(event) => void submit(event)}>
    <div className="settlement-form-fields">
      <AmountInput name="amount" label={`${verb}金額`} autoFocus {...amount.props} />
      <DatePickerInput label="日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} valueFormat="YYYY年M月D日" value={settledOn} onChange={(value) => { if (value) setSettledOn(value); }} required />
    </div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="settlement-form-actions">
      <Button type="button" variant="subtle" color="ledger" onClick={() => amount.reset(remaining)}>全部 {ntd(remaining)}</Button>
      <span>
        <Button type="button" variant="default" onClick={onCancel}>取消</Button>
        <Button type="submit" loading={busy}>儲存</Button>
      </span>
    </div>
  </form>;
}
