// 同名對象依建立順序編號，1 表示第一位。傳入的對象必須已依建立順序排好。
// 序號屬於「人」而不是「每筆往來」：同一個人借兩次仍然是同一位。
export function sameNameIndexes(counterparties: ReadonlyArray<{ id: string; name: string }>) {
  const seen = new Map<string, number>();
  const indexes = new Map<string, number>();
  for (const { id, name } of counterparties) {
    const index = (seen.get(name) ?? 0) + 1;
    seen.set(name, index);
    indexes.set(id, index);
  }
  return indexes;
}
