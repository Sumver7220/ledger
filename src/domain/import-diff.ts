type Totals = { transactionCount: number; transactionTotal: number };

// 來源要從備份內容算，正式版要從實際寫入的資料算；用同一個數字比對，差異永遠是 0。
export function importDifferences(source: Totals, imported: Totals) {
  return source.transactionCount === imported.transactionCount && source.transactionTotal === imported.transactionTotal
    ? []
    : [{ location: "transactions", explanation: "收支筆數或金額合計不一致" }];
}
