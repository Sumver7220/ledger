import type { Schemas } from "@/contracts";

type EntryChannel = Schemas["EntryChannel"];

// 交易「記帳來源」的畫面名稱（F06）。只依 channel 對應，不從是否連到計畫期次推測。
const channelLabels: Record<EntryChannel, string> = {
  web: "網站",
  shortcut: "iPhone 捷徑",
  fixed_plan: "固定支出",
  installment_plan: "分期付款",
  csv: "帳單匯入",
  data_import: "資料匯入",
  line: "LINE",
};

/** 明細的來源名稱；不認得的值保守顯示「其他來源」。 */
export function channelLabel(channel: string): string {
  return Object.hasOwn(channelLabels, channel) ? channelLabels[channel as EntryChannel] : "其他來源";
}

/** 所有紀錄的「記帳來源」篩選只提供這兩種；「網站」只代表 web，不含固定、分期或匯入。 */
export const recordsChannelFilters = [
  { value: "shortcut", label: "iPhone 捷徑" },
  { value: "web", label: "網站" },
] as const;
export type RecordsChannelFilter = (typeof recordsChannelFilters)[number]["value"];

/** 網址上的 channel：前端不提供的值（csv、亂碼）一律當成沒有篩選。 */
export function parseRecordsChannel(value: unknown): RecordsChannelFilter | undefined {
  return recordsChannelFilters.find((item) => item.value === value)?.value;
}

export const recordsChannelLabel = (value: RecordsChannelFilter) => recordsChannelFilters.find((item) => item.value === value)!.label;

const taipeiParts = (iso: string) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}).formatToParts(new Date(iso)).map((part) => [part.type, part.value]));

/**
 * 記下時間（createdAt）以台北時間寫成「11/25 10:00」；不是今年（同以台北判定）的加上年份「2025/11/25 10:00」。
 * `todayYear` 是台北的今年，預設取瀏覽器目前時間。
 */
export function formatRecordedAt(iso: string, todayYear = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric" }).format(new Date())): string {
  const parts = taipeiParts(iso);
  const label = `${Number(parts.month)}/${Number(parts.day)} ${parts.hour}:${parts.minute}`;
  return parts.year === todayYear ? label : `${parts.year}/${label}`;
}
