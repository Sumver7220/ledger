import { taipeiDate } from "@/shared/domain/taipei-date";
import { isTestMode } from "@/shared/server/db/database-url";

// 系統唯一的「現在時間」來源。月界、月底與「截至目前」的換算由 domain 層依此計算。
// 測試模式下預設固定在 Asia/Taipei 2026-11-25 10:00，可經 /api/test/clock 覆寫。
const TEST_DEFAULT_NOW = "2026-11-25T10:00:00+08:00";

const state = globalThis as unknown as { __ledgerClockOverride?: string };

export function now(): Date {
  if (!isTestMode()) return new Date();
  return new Date(state.__ledgerClockOverride ?? TEST_DEFAULT_NOW);
}

/** 台北的今天（YYYY-MM-DD）與本月（YYYY-MM）。 */
export const currentTaipeiDate = () => taipeiDate(now());
export const currentTaipeiMonth = () => currentTaipeiDate().slice(0, 7);

export function setTestNow(iso: string): void {
  if (Number.isNaN(new Date(iso).getTime())) throw new Error(`時間格式不正確：${iso}`);
  state.__ledgerClockOverride = iso;
}

export function resetTestNow(): void {
  delete state.__ledgerClockOverride;
}
