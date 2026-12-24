// 帳本的「今天」與「本月」一律以台北時間判定。
const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });

/** 某一瞬間在 Asia/Taipei 的日期（YYYY-MM-DD）。 */
export const taipeiDate = (instant: Date) => dateFormat.format(instant);
