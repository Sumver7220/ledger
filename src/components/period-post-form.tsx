"use client";

import { useState } from "react";
import { Button } from "@mantine/core";
import { useForm } from "@mantine/form";
import { AmountInput } from "@/components/amount-input";
import { amountRule } from "@/components/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/components/form-number-field";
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
  const form = useForm({
    mode: "uncontrolled",
    initialValues: { amount: period.plannedAmount as number | string, date: period.dueDate },
    // 以畫面上的原文驗證；非法時錯誤顯示在欄位下方，不送出。
    validate: { amount: ruleValidator(amountRule(1)) },
  });
  const amountText = form.useWatchValue("amount");
  const [error, setError] = useState("");
  const postKey = useIdempotencyKey();

  async function confirm(values: typeof form.values) {
    if (form.submitting) return;
    const actualAmount = ruleValue(amountRule(1), values.amount);
    setError("");
    const endpoint = `/api/v1/plans/${period.planId}/periods/${period.sequence}/post`;
    const payload = JSON.stringify({ actualAmount, transactionDate: values.date });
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
  }

  return <form className="action-row-form" noValidate onSubmit={form.onSubmit(confirm, () => form.getInputNode("amount")?.focus())} aria-label={`記下${period.planName}本次`}>
    <AmountInput label="實付金額（元）" aria-label="實付金額（元）" key={form.key("amount")} {...numberFieldProps(form, "amount")} />
    <DatePickerInput label="入帳日期" aria-label="入帳日期" ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} valueFormat="YYYY年M月D日" withAsterisk key={form.key("date")} {...form.getInputProps("date")} />
    <div className="action-row-form-actions">
      <Button type="button" variant="default" onClick={onCancel}>取消</Button>
      <Button type="submit" loading={form.submitting}>確認入帳</Button>
    </div>
    {period.planKind === "installment" && Number(amountText) !== period.plannedAmount && <p className="action-row-hint">金額不同時，差額會由最後一期吸收。</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </form>;
}
