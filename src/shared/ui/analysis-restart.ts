/**
 * 主導覽「分析」的重新開始意圖（N01 技術計畫 3.1）：回到伺服器本月的單月去向，
 * 不沿用 Activity 保留的舊月份、彙總依據、排序或顯示全部。與 records 的訊號分開。
 */
import { createRestartSignal } from "./restart-signal";

const signal = createRestartSignal();

export const requestAnalysisRestart = signal.request;
export const isAnalysisRestartPending = signal.isPending;
export const finishAnalysisRestart = signal.finish;
export const subscribeAnalysisRestart = signal.subscribe;
export const analysisRestartVersion = signal.version;
