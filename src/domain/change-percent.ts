// 百分比的取整規則：單月去向（N01）與既有趨勢分析共用，同一完整月份在兩個模式顯示相同百分比。
// 採 Math.round（半值往正方向：2.5 → 3、-2.5 → -2），-0 正規化為 0。

export function roundPercent(value: number): number {
  return Math.round(value) + 0;
}

/**
 * 與上期相比的增減百分比；只有上期 > 0 時提供。
 * 運算式沿用既有分析的 (本期 − 上期) ÷ 上期 × 100，再取整一次；不先取整比例，也不換成其他運算順序，
 * 以免在浮點邊界（例如 29／40）與既有結果不同。
 */
export function changePercent(current: number, previous: number): number | null {
  return previous > 0 ? roundPercent(((current - previous) / previous) * 100) : null;
}
