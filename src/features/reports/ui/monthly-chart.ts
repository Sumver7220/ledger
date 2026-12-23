export function monthlyChartTickLabel(value: number) {
  const absolute = Math.abs(value);
  const unit = absolute >= 100_000_000 ? 100_000_000 : absolute >= 10_000 ? 10_000 : 1;
  return `${value < 0 ? "−" : ""}${(absolute / unit).toLocaleString("zh-TW")}${unit === 100_000_000 ? " 億" : unit === 10_000 ? " 萬" : ""}`;
}

function niceMaximum(value: number) {
  if (value <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].map((step) => step * magnitude).find((number) => number >= value) ?? value;
}

export function monthlyChartScale(values: number[]) {
  const maximum = niceMaximum(Math.max(...values, 0));
  const negative = niceMaximum(Math.max(...values.map((value) => -value), 0));
  // 有負數時留下可辨識的零軸下方區域；同一張圖仍共用一個線性刻度。
  const minimum = negative ? -Math.max(negative, maximum / 4) : 0;
  const span = Math.max(maximum - minimum, 1);
  const position = (value: number) => ((value - minimum) / span) * 100;
  const ticks = minimum < 0
    ? maximum > 0 ? [minimum, 0, maximum / 2, maximum] : [minimum, minimum / 2, 0]
    : [0, (maximum || 1) / 2, maximum || 1];
  return {
    minimum,
    maximum,
    ticks,
    position,
    bar(value: number) {
      return { bottom: `${position(0)}%`, height: `${(Math.abs(value) / span) * 100}%`, minHeight: value === 0 ? 0 : 2, ...(value < 0 ? { transform: "translateY(100%)" } : {}) };
    },
  };
}
