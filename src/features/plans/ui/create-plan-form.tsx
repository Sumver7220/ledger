"use client";

import { useEffect, useState } from "react";
import { Button, Checkbox, Input, Radio, SegmentedControl, Select, TextInput } from "@mantine/core";
import { isNotEmpty } from "@mantine/form";
import { useLedgerForm } from "@/shared/ui/use-ledger-form";
import { AmountInput } from "@/shared/ui/amount-input";
import { amountRule, wholeNumberRule } from "@/shared/ui/use-number-field";
import { numberFieldProps, ruleValidator, ruleValue } from "@/shared/ui/form-number-field";
import { checkWholeNumber } from "@/shared/ui/amount-text";
import { DatePicker, MonthPickerInput } from "@mantine/dates";
import type { Schemas } from "@/contracts";
import { api, failureText } from "@/shared/ui/api";
import { MAX_AMOUNT } from "@/shared/domain/amount";
import { distributeInstallmentAmount } from "@/features/plans/domain/installment-financials";
import { money, shortDate, taipeiToday } from "@/shared/ui/format";
import { CONNECTION_LOST_MESSAGE, useIdempotencyKey } from "@/shared/ui/idempotency-key";
import { paymentMethodHint, paymentMethodOptions, paymentSourceHint, suggestedPaymentMethod } from "@/shared/domain/payment-methods";
import { CategoryTiles } from "@/shared/ui/category-tiles";
import { DayOfMonthGrid, daysText } from "./day-of-month-grid";
import type { Category, PaymentSource } from "./plan-types";

const monthPickerProps = { valueFormat: "YYYY年M月", defaultLevel: "year", maxLevel: "year", monthsListFormat: "M月", yearLabelFormat: "YYYY年", ariaLabels: { nextYear: "下一年", previousYear: "上一年" } } as const;

export function CreatePlanForm({ kind, categories, sources, methodOrder, onCancel, onCreated }: {
  kind: "fixed" | "installment";
  categories: Category[];
  sources: PaymentSource[];
  methodOrder: string[];
  onCancel: () => void;
  onCreated: (message: string) => Promise<void>;
}) {
  const installment = kind === "installment";
  const saveKey = useIdempotencyKey();
  const [error, setError] = useState("");
  // 手動選過付款方式後，換來源不覆蓋；沒選過就跟著來源類型（信用卡→信用卡）。
  const [methodChoice, setMethodChoice] = useState<string | null>(null);
  // 扣款日、期數超出範圍時顯示錯誤，不再被夾到邊界（例如 35 日變成 31 日）。數字欄位保留原文，送出時才轉成數字。
  const form = useLedgerForm({
    initialValues: {
      name: "",
      plannedAmount: "" as number | string,
      totalAmount: "" as number | string,
      totalPeriods: "" as number | string,
      categoryId: null as string | null,
      sourceId: null as string | null,
      schedule: "monthly" as "monthly" | "dates",
      days: [] as number[],
      dates: [] as string[],
      startMonth: `${taipeiToday().slice(0, 7)}-01`,
      endMonth: null as string | null,
      processed: 0 as number | string,
      backfill: "" as "" | "mark" | "backfill",
      active: true,
    },
    validate: {
      name: (value) => isNotEmpty("請輸入名稱。")(value.trim()),
      plannedAmount: (value) => installment ? null : ruleValidator(amountRule(1))(value),
      totalAmount: (value) => installment ? ruleValidator(amountRule(1))(value) : null,
      totalPeriods: (value) => installment ? ruleValidator(wholeNumberRule(1, 360, "總期數"))(value) : null,
      categoryId: isNotEmpty("請選擇分類。"),
      sourceId: isNotEmpty("請選擇付款來源。"),
      days: (value, values) => (installment || values.schedule === "monthly") && !value.length ? "請至少選一個扣款日期" : null,
      dates: (value, values) => !installment && values.schedule === "dates" && !value.length ? "請至少選一個扣款日期" : null,
      processed: (value) => installment ? ruleValidator(wholeNumberRule(0, 360, "已付期數"))(value) : null,
      backfill: (value, values) => {
        const processed = checkWholeNumber(values.processed, { min: 0, max: 360, label: "已付期數" });
        return installment && processed.ok && processed.value > 0 && !value ? "請選擇是否補建歷史交易" : null;
      },
    },
  });
  const fieldsInOrder = ["name", ...(installment ? ["totalAmount", "totalPeriods"] : ["plannedAmount"]), "categoryId", "sourceId", "days", "dates", ...(installment ? ["processed", "backfill"] : [])];
  // 分類是圖示格子（CategoryTiles），沒有 data-path，從這張表單裡找第一個分類格子。
  function focusFirst(errors: Record<string, unknown>, _values: unknown, event?: React.FormEvent<HTMLFormElement>) {
    const first = fieldsInOrder.find((path) => errors[path]);
    if (first === "categoryId") event?.currentTarget.querySelector<HTMLButtonElement>(".category-tiles-option")?.focus();
    else if (first === "days") event?.currentTarget.querySelector<HTMLButtonElement>(".day-grid-day")?.focus();
    else if (first === "dates") event?.currentTarget.querySelector<HTMLButtonElement>(".mantine-DatePicker-day:not([data-outside])")?.focus();
    else if (first) form.getInputNode(first)?.focus();
  }
  // 改了已付期數，原本對「要不要補建」的選擇就不算數，要重新選。
  const processedField = numberFieldProps(form, "processed");
  const processedProps = { ...processedField, onChange: (value: number | string) => { processedField.onChange(value); form.setFieldValue("backfill", ""); } };

  const categoryId = form.useWatchValue("categoryId");
  const sourceId = form.useWatchValue("sourceId");
  const startMonth = form.useWatchValue("startMonth").slice(0, 7);
  const methodValue = methodChoice ?? suggestedPaymentMethod(sources.find((item) => item.paymentSourceId === sourceId)?.sourceType);
  const processedCheck = checkWholeNumber(form.useWatchValue("processed"), { min: 0, max: 360, label: "已付期數" });
  const processedCount = processedCheck.ok ? processedCheck.value : 0;
  const scheduleChoice = form.useWatchValue("schedule");
  const schedule = installment ? "monthly" : scheduleChoice;
  const days = form.useWatchValue("days");
  const dates = form.useWatchValue("dates");
  const dayValue = days.length ? days.join(",") : null;
  const plannedCheck = checkWholeNumber(form.useWatchValue("plannedAmount"), { min: 1, max: MAX_AMOUNT, label: "每期預計金額" });
  const [preview, setPreview] = useState<Array<{ month: string; dueDate: string; movedToMonthEnd: boolean }>>([]);

  useEffect(() => {
    if (installment || schedule !== "monthly" || dayValue === null) return;
    let active = true;
    void api<Schemas["SchedulePreview"]>(`/api/v1/plans/schedule-preview?daysOfMonth=${dayValue}&startMonth=${startMonth}&count=4`).then((result) => {
      if (active && result.ok && result.data) setPreview(result.data.dates);
    });
    return () => { active = false; };
  }, [installment, schedule, dayValue, startMonth]);

  const totalCheck = checkWholeNumber(form.useWatchValue("totalAmount"), { min: 1, max: MAX_AMOUNT, label: "分期總額" });
  const periodsCheck = checkWholeNumber(form.useWatchValue("totalPeriods"), { min: 1, max: 360, label: "總期數" });
  const amounts = installment && totalCheck.ok && periodsCheck.ok && periodsCheck.value <= totalCheck.value ? distributeInstallmentAmount(totalCheck.value, periodsCheck.value) : null;

  async function submit(values: typeof form.values) {
    if (form.submitting) return;
    setError("");
    const common = { name: values.name.trim(), categoryId: values.categoryId!, paymentSourceId: values.sourceId!, paymentMethod: methodValue };
    const startMonth = values.startMonth.slice(0, 7);
    const endpoint = installment ? "/api/v1/plans/installments" : "/api/v1/plans/fixed";
    let backfilled = false;
    let payload: string;
    if (installment) {
      const processedPeriods = ruleValue(wholeNumberRule(0, 360, "已付期數"), values.processed);
      backfilled = processedPeriods > 0 && values.backfill === "backfill";
      payload = JSON.stringify({ ...common, dayOfMonth: values.days[0], startMonth, totalAmount: ruleValue(amountRule(1), values.totalAmount), totalPeriods: ruleValue(wholeNumberRule(1, 360, "總期數"), values.totalPeriods), carryOver: { processedPeriods, backfillTransactions: backfilled } });
    } else {
      const plannedAmount = ruleValue(amountRule(1), values.plannedAmount);
      payload = JSON.stringify(values.schedule === "dates"
        ? { ...common, plannedAmount, dates: [...values.dates].sort(), active: values.active }
        : { ...common, plannedAmount, daysOfMonth: values.days, startMonth, endMonth: values.endMonth?.slice(0, 7) || undefined, active: values.active });
    }
    const result = await api(endpoint, { method: "POST", idempotencyKey: saveKey.keyFor(endpoint + payload), body: payload });
    if (!result.ok) { setError(failureText(result, "目前無法建立計畫，請稍後再試。", CONNECTION_LOST_MESSAGE)); return; }
    saveKey.clear();
    await onCreated(`${installment ? "分期" : "固定支出"}計畫已建立${backfilled ? "，並補建了前面的支出。" : "，還沒有新增支出紀錄。"}`);
  }

  return <section className="panel plan-create-panel" role="region" aria-label={installment ? "新增分期" : "新增固定支出"}>
    <h2>{installment ? "新增分期" : "新增固定支出"}</h2>
    <form className="form-stack plan-create-form" noValidate onSubmit={form.onSubmit(submit, focusFirst)}>
      <TextInput className={installment ? "plan-create-wide" : undefined} name="name" label="名稱" withAsterisk maxLength={80} placeholder={installment ? "例如：筆記型電腦" : "例如：影音訂閱"} key={form.key("name")} {...form.getInputProps("name")} />
      {installment
        ? <><AmountInput label="分期總額" key={form.key("totalAmount")} {...numberFieldProps(form, "totalAmount")} /><AmountInput label="總期數" key={form.key("totalPeriods")} {...numberFieldProps(form, "totalPeriods")} /></>
        : <AmountInput name="plannedAmount" label="每期預計金額" key={form.key("plannedAmount")} {...numberFieldProps(form, "plannedAmount")} />}
      {amounts && <p className="plan-create-note">每期 {money(amounts[0]!)}{amounts.at(-1) !== amounts[0] ? `，尾差放在最後一期 ${money(amounts.at(-1)!)}` : ""}</p>}
      <CategoryTiles name="categoryId" categories={categories} value={categoryId} onChange={(value) => form.setFieldValue("categoryId", value)} error={form.errors.categoryId as string | undefined} />
      <Select name="paymentSourceId" label="付款來源" description={paymentSourceHint} withAsterisk placeholder={sources.length ? "選擇付款來源" : "請先到設定新增"} data={sources.map((item) => ({ value: item.paymentSourceId, label: item.name }))} key={form.key("sourceId")} {...form.getInputProps("sourceId")} />
      <Select name="paymentMethod" label="付款方式" description={paymentMethodHint} allowDeselect={false} value={methodValue} onChange={(value) => { if (value) setMethodChoice(value); }} data={paymentMethodOptions(methodOrder)} />
      {!installment && <SegmentedControl className="plan-create-wide" aria-label="扣款方式" data={[{ value: "monthly", label: "每月幾號" }, { value: "dates", label: "指定日期" }]} key={form.key("schedule")} {...form.getInputProps("schedule")} />}
      {schedule === "monthly"
        ? <>
          <div className="plan-schedule-field">
            <DayOfMonthGrid label="每月扣款日" required multiple={!installment} value={days} onChange={(update) => form.setFieldValue("days", update)} error={form.errors.days as string | undefined} />
            {!installment && days.length > 0 && <p className="plan-create-note">每月 {days.length} 次：{daysText(days)}</p>}
          </div>
          <MonthPickerInput label="開始月份" key={form.key("startMonth")} {...form.getInputProps("startMonth")} {...monthPickerProps} />
          {!installment && <MonthPickerInput className="scheduled-end-month" label="結束月份（選填）" clearable key={form.key("endMonth")} {...form.getInputProps("endMonth")} {...monthPickerProps} />}
        </>
        : <Input.Wrapper className="plan-schedule-field" label="扣款日期" withAsterisk error={form.errors.dates as string | undefined}>
          <DatePicker type="multiple" aria-label="扣款日期" value={dates} onChange={(value) => form.setFieldValue("dates", value)} getDayProps={(date) => ({ "data-date": date })} ariaLabels={{ nextMonth: "下一個月", previousMonth: "上一個月" }} />
          {dates.length > 0 && <p className="plan-create-note">{dates.length} 次{plannedCheck.ok ? `，共 ${money(dates.length * plannedCheck.value)}` : ""}</p>}
        </Input.Wrapper>}
      {installment && <>
        <AmountInput label="已付期數" key={form.key("processed")} {...processedProps} />
        {processedCount > 0 && <Radio.Group className="plan-create-wide" label={`已付 ${processedCount} 期，要怎麼處理？`} key={form.key("backfill")} {...form.getInputProps("backfill")}>
          <div className="plan-scope-options"><Radio value="mark" label="不補建，只標記已處理" /><Radio value="backfill" label={`補建前 ${processedCount} 期的支出`} /></div>
        </Radio.Group>}
      </>}
      {!installment && <>
        <Checkbox className="plan-create-wide" name="active" label="啟用計畫" key={form.key("active")} {...form.getInputProps("active", { type: "checkbox" })} />
        {schedule === "monthly" && <div className="plan-create-wide">
          <div className="schedule-preview" aria-label="日期預覽">{preview.length && dayValue ? preview.map((item) => <span key={item.dueDate}>{shortDate(item.dueDate)}{item.movedToMonthEnd ? "（月底）" : ""}</span>) : <span>{dayValue ? "正在計算接下來的扣款日期…" : "在上面點選每月扣款日。"}</span>}</div>
          <p className="plan-create-note">沒有該日的月份會排在當月最後一天</p>
        </div>}
      </>}
      {error && <p className="form-error plan-create-wide" role="alert">{error}</p>}
      <div className="plan-form-actions plan-create-wide">
        <Button type="button" variant="default" onClick={onCancel}>取消</Button>
        <Button type="submit" loading={form.submitting}>儲存</Button>
      </div>
    </form>
  </section>;
}
