/** 「1500」「1,500」「NT$ 1,500」都視為金額 1500；其他文字回傳 null，只做文字搜尋（R06）。 */
export function searchAmount(q: string): number | null {
  const text = q.trim().replace(/^NT\$\s*/i, "").replace(/,/g, "").trim();
  if (!/^\d{1,9}$/.test(text)) return null;
  const amount = Number(text);
  return amount > 0 ? amount : null;
}
