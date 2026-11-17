import type { Schemas } from "@/contracts";

type Category = Schemas["Category"];

/** 子類別寫成「餐飲 › 早餐」；大類只寫自己的名稱。 */
export function categoryPath(category: { name: string; parentName?: string | null }) {
  return category.parentName ? `${category.parentName} › ${category.name}` : category.name;
}

/** 依清單順序排列大類，每個大類後面緊接它的子類別；label 為完整路徑。 */
export function orderedCategories(all: Category[], include: (category: Category) => boolean = () => true) {
  const byId = new Map(all.map((category) => [category.categoryId, category]));
  const pathOf = (category: Category) => categoryPath({ name: category.name, parentName: category.parentCategoryId ? byId.get(category.parentCategoryId)?.name : null });
  const shown = all.filter(include);
  const ordered: Category[] = [];
  for (const parent of shown.filter((category) => !category.parentCategoryId)) {
    ordered.push(parent, ...shown.filter((category) => category.parentCategoryId === parent.categoryId));
  }
  // 大類沒被列出（例如已封存）時，子類別仍排在最後，不會消失。
  ordered.push(...shown.filter((category) => !ordered.includes(category)));
  return ordered.map((category) => ({ category, label: pathOf(category) }));
}

/** Mantine Select 用的選項。 */
export function categorySelectData(all: Category[], include?: (category: Category) => boolean, suffix: (category: Category) => string = () => "") {
  return orderedCategories(all, include).map(({ category, label }) => ({ value: category.categoryId, label: `${label}${suffix(category)}` }));
}
