"use client";

import { Select } from "@mantine/core";
import type { Schemas } from "@/contracts";

type Category = Schemas["Category"];

/**
 * 兩層分類：先選「大類」，大類有子類別時才出現「子類別」（可不選，記在大類）。
 * 值是選到的分類識別（子類別或大類）；換大類時直接改成大類，子類別自然清掉。
 * `categories` 傳入同一種收支的分類；已封存的只有在是目前的值（或它的大類）時才列出，讓舊紀錄的分類照常顯示。
 * 有 `name` 時另外送出隱藏欄位，給以 FormData 送出的表單使用。
 * `error` 顯示在大類下方。
 */
export function CategoryPicker({ categories, value, onChange, name, required, error, placeholder = "選擇大類" }: {
  categories: Category[];
  value: string | null;
  onChange: (categoryId: string | null) => void;
  name?: string;
  required?: boolean;
  error?: string;
  placeholder?: string;
}) {
  const current = categories.find((category) => category.categoryId === value);
  const shown = categories.filter((category) => !category.archived || category.categoryId === value || category.categoryId === current?.parentCategoryId);
  const groupValue = current ? current.parentCategoryId ?? current.categoryId : null;
  const subcategoryValue = current?.parentCategoryId ? current.categoryId : null;
  const option = (category: Category) => ({ value: category.categoryId, label: category.name });
  const groups = shown.filter((category) => !category.parentCategoryId).map(option);
  const subcategories = shown.filter((category) => groupValue !== null && category.parentCategoryId === groupValue).map(option);

  return <>
    {name && <input type="hidden" name={name} value={value ?? ""} readOnly />}
    <Select label="大類" aria-label="大類" value={groupValue} onChange={onChange} allowDeselect={false} required={required} withAsterisk={required} error={error} placeholder={placeholder} data={groups} />
    {subcategories.length > 0 && <Select
      label="子類別" aria-label="子類別" value={subcategoryValue} onChange={(next) => onChange(next ?? groupValue)}
      placeholder="不選（記在大類）" clearable clearButtonProps={{ "aria-label": "清除子類別", "aria-hidden": false, tabIndex: 0 }} data={subcategories}
    />}
  </>;
}
