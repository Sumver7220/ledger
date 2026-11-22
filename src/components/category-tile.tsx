import { categoryIcon } from "@/lib/category-icons";

/** 分類圖示方塊：淡色圓角底＋線條圖示。只是視覺輔助，旁邊一定有分類文字，所以不朗讀。 */
export function CategoryTile({ names, kind = "expense", size = "md" }: {
  names: (string | null | undefined)[];
  kind?: "income" | "expense";
  size?: "sm" | "md";
}) {
  const { icon: Icon, tone } = categoryIcon(names, kind);
  return <span className="category-tile" data-tone={tone} data-size={size} aria-hidden="true">
    <Icon strokeWidth={1.75} />
  </span>;
}
