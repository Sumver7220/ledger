type EntryTitleInput = { title: string; merchant: string; categoryName?: string | null; kind: "income" | "expense" };

/** 沒填項目時用的名稱：商家，再來是選到的分類（子類別優先）；都沒有時為空字串。 */
export function suggestedEntryTitle({ merchant, categoryName, kind }: Omit<EntryTitleInput, "title">) {
  return merchant.trim() || categoryName || (kind === "income" ? "收入" : "");
}

/** 送出的項目（TX-F52）：有填就用填的，沒填用上面的名稱。 */
export function entryTitle({ title, ...rest }: EntryTitleInput) {
  return title.trim() || suggestedEntryTitle(rest);
}
