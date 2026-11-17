"use client";

import { FormEvent, useState } from "react";
import { Button } from "@mantine/core";
import { AmountInput } from "@/components/amount-input";
import { amountRule, useNumberField } from "@/components/use-number-field";
import { DatePickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { ntd } from "@/lib/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/lib/idempotency-key";

type Period = Pick<Schemas["PlanPeriodItem"], "planId" | "planName" | "planKind" | "sequence" | "dueDate" | "plannedAmount">;

// 實付金額可能和預計不同，所以「記下本次」一定先就地確認金額與日期（2026-11-04 使用者選定）。
export function PeriodPostForm<Result>({ period, onCancel, onPosted }: {
  period: Period;
  onCancel: () => void;
  onPosted: (message: string, result: Result) => void;
}) {
  const amount = useNumberField(period.plannedAmount, amountRule(1));
  const [date, setDate] = useState(period.dueDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const postKey = useIdempotencyKey();

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    // 以畫面上的原文驗證；非法時錯誤顯示在欄位下方，不送出。
    const actualAmount = amount.validate();
    if (actualAmount === null) return;
    setBusy(true);
    setError("");
    const endpoint = `/api/v1/plans/${period.planId}/periods/${period.sequence}/post`;
    const payload = JSON.stringify({ actualAmount, transactionDate: date });
    try {
      // 回應遺失時可能已入帳：內容沒變就沿用同一把鍵，重按會拿到前次結果，不會出現「本期已入帳」（004 FR-005）。
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": postKey.keyFor(endpoint + payload) },
        body: payload,
      }).catch(() => null);
      if (!response) { setError(CONNECTION_LOST_MESSAGE); return; }
      const result = await response.json().catch(() => null) as (Result & { error?: { message?: string } }) | null;
      if (!response.ok) { setError(result?.error?.message ?? "入帳失敗，請重試"); return; }
      postKey.clear();
      onPosted(`已記下「${period.planName}」${ntd(actualAmount)}`, result as Result);
    } finally {
      setBusy(false);
    }
  }

  return <form className="action-row-form" onSubmit={confirm} aria-label={`記下${period.planName}本次`}>
    <AmountInput label="實付金額（元）" aria-label="實付金額（元）" {...amount.props} />
    <DatePickerInput label="入帳日期" aria-label="入帳日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} value={date} valueFormat="YYYY年M月D日" onChange={(value) => value && setDate(value)} required />
    <div className="action-row-form-actions">
      <Button type="button" variant="default" onClick={onCancel}>取消</Button>
      <Button type="submit" loading={busy}>確認入帳</Button>
    </div>
    {period.planKind === "installment" && Number(amount.value) !== period.plannedAmount && <p className="action-row-hint">金額不同時，差額會由最後一期吸收。</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </form>;
}
