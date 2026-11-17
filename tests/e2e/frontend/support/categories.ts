import assert from "node:assert/strict";
import type { FrontendWorld } from "./world";

// 兩層分類的測試輔助：以「大類」與「子類別」名稱找分類識別，或把「餐飲 › 早餐」拆成名稱與所屬大類。
export type SettingsCategory = { categoryId: string; name: string; kind: string; archived: boolean; parentCategoryId: string | null };

export async function expenseCategories(world: FrontendWorld, userName?: string) {
  const settings = await world.api<{ categories?: SettingsCategory[] }>("GET", "/settings", {}, userName);
  assert.equal(settings.status, 200, `讀取帳本分類失敗（${settings.status}）`);
  return (settings.body.categories ?? []).filter((item) => item.kind === "expense" && !item.archived);
}

export async function categoryIdOf(world: FrontendWorld, group: string, child?: string) {
  const categories = await expenseCategories(world);
  const parent = categories.find((item) => !item.parentCategoryId && item.name === group);
  assert.ok(parent, `找不到大類「${group}」`);
  if (!child) return parent.categoryId;
  const sub = categories.find((item) => item.parentCategoryId === parent.categoryId && item.name === child);
  assert.ok(sub, `找不到「${group}」底下的子類別「${child}」`);
  return sub.categoryId;
}

/** 「餐飲 › 早餐」→ { name: "早餐", parentName: "餐飲" }；只有大類時 parentName 為 null。 */
export function categoryFromPath(path: string) {
  const [group, child] = path.split("›").map((part) => part.trim());
  return child ? { name: child, parentName: group } : { name: group, parentName: null };
}
