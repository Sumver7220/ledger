"use client";

import { useId } from "react";
import type { Schemas } from "@/contracts";
import { CategoryTile } from "@/components/category-tile";

type Category = Schemas["Category"];

/**
 * 兩層分類的圖示格子：大類一排格子；選了有子類別的大類，下方出現子類別按鈕，第一個「只記{大類}」表示不細分。
 * 值是選到的分類識別（子類別或大類）；換大類時直接改成大類，子類別自然清掉。
 * 已封存的分類只有在是目前的值（或它的大類）時才列出，讓舊紀錄照常顯示。
 * 有 `name` 時另外送出隱藏欄位，給以 FormData 送出的表單使用。`error` 顯示在格子下方。
 */
export function CategoryTiles({ categories, value, onChange, kind = "expense", label = "分類", name, error }: {
  categories: Category[];
  value: string | null;
  onChange: (categoryId: string) => void;
  kind?: "income" | "expense";
  label?: string;
  name?: string;
  error?: string;
}) {
  const labelId = useId();
  const current = categories.find((category) => category.categoryId === value);
  const groupValue = current ? current.parentCategoryId ?? current.categoryId : null;
  const shown = categories.filter((category) => !category.archived || category.categoryId === value || category.categoryId === groupValue);
  const groups = shown.filter((category) => !category.parentCategoryId);
  const group = groups.find((category) => category.categoryId === groupValue);
  const children = group ? shown.filter((category) => category.parentCategoryId === group.categoryId) : [];

  return <div className="category-tiles" data-invalid={error ? "true" : undefined}>
    {name && <input type="hidden" name={name} value={value ?? ""} readOnly />}
    <span className="category-tiles-label" id={labelId}>{label}</span>
    <div className="category-tiles-grid" role="radiogroup" aria-labelledby={labelId} aria-invalid={error ? true : undefined}>
      {groups.map((category) => {
        const checked = category.categoryId === groupValue;
        return <button key={category.categoryId} type="button" role="radio" aria-checked={checked} className="category-tiles-option" onClick={() => onChange(category.categoryId)}>
          <CategoryTile names={[category.name]} kind={kind} />
          <span>{category.name}</span>
        </button>;
      })}
    </div>
    {group && children.length > 0 && <div className="category-tiles-children" role="radiogroup" aria-label={`${group.name}的子類別`}>
      <button type="button" role="radio" aria-checked={value === group.categoryId} className="category-tiles-chip" onClick={() => onChange(group.categoryId)}>只記{group.name}</button>
      {children.map((child) => <button key={child.categoryId} type="button" role="radio" aria-checked={value === child.categoryId} className="category-tiles-chip" onClick={() => onChange(child.categoryId)}>{child.name}</button>)}
    </div>}
    {error && <p className="category-tiles-error" role="alert">{error}</p>}
  </div>;
}
