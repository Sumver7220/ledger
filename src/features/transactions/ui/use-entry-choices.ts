"use client";

import { useState } from "react";
import { paymentMethodOptions, suggestedPaymentMethod } from "@/shared/domain/payment-methods";
import type { EntrySettings } from "./use-entry-settings";

/**
 * 記帳表單的分類、付款來源與付款方式。
 * 使用者的選擇和預設值分開存：沒選過時畫面上的值由預設值補上，設定較晚載入也不會把預設值當成使用者選的。
 */
export function useEntryChoices(settings: EntrySettings | null, kind: "income" | "expense") {
  const [categoryChoice, setCategoryChoice] = useState<{ income?: string; expense?: string }>({});
  const [sourceChoice, setSourceChoice] = useState<string | null | undefined>(undefined);
  // 手動選過付款方式後，換來源不能把 LINE Pay 等選擇蓋回去。
  const [methodChoice, setMethodChoice] = useState<string | null>(null);

  const categories = settings?.categories.filter((category) => !category.archived && category.kind === kind) ?? [];
  const sources = settings?.paymentSources.filter((source) => !source.archived) ?? [];
  const categoryId = categoryChoice[kind] ?? (kind === "expense" ? settings?.defaults.category?.categoryId ?? null : null);
  const category = categories.find((item) => item.categoryId === categoryId) ?? null;
  const sourceId = sourceChoice !== undefined ? sourceChoice : settings?.defaults.paymentSource?.paymentSourceId ?? null;
  const sourceType = sources.find((source) => source.paymentSourceId === sourceId)?.sourceType;
  const method = methodChoice ?? (sourceChoice === undefined ? settings?.defaults.paymentMethod : null) ?? suggestedPaymentMethod(sourceType);

  return {
    categories, categoryId, category,
    parentCategory: categories.find((item) => item.categoryId === category?.parentCategoryId) ?? null,
    chooseCategory: (value: string) => setCategoryChoice((choice) => ({ ...choice, [kind]: value })),
    sourceId, sourceOptions: sources.map((source) => ({ value: source.paymentSourceId, label: source.name })), chooseSource: setSourceChoice,
    method, methodOptions: paymentMethodOptions(settings?.paymentMethodOrder), chooseMethod: (value: string | null) => { if (value) setMethodChoice(value); },
    // 收入沒有付款欄位：送現金、不帶付款來源。
    payment: kind === "income" ? { paymentMethod: "cash" } : { paymentMethod: method, paymentSourceId: sourceId ?? undefined },
  };
}
