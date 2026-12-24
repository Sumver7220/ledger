/**
 * 主導覽「所有紀錄」的重新開始意圖（F07 第 11.2 節）。
 *
 * bfcacheId 只在 push／replace 建立新區段時改變：同頁（只差查詢字串）導覽不會變，
 * 跨頁回來時重建的工作區又會依暫存還原相同條件的頁次。所以主導覽在點擊時明確標記，
 * 工作區據此忽略舊網址參數與暫存位置；明細返回連結不經過這裡，仍照原網址＋暫存還原。
 * 機制與分析頁共用 restart-signal，但各自一個訊號，互不重設。
 */
import { createRestartSignal } from "./restart-signal";

const signal = createRestartSignal();

/** 主導覽確定前往 /records 時呼叫（已通過未儲存確認）。 */
export const requestRecordsRestart = signal.request;
/** 工作區建立時讀取：這次是否為主導覽的重新開始。 */
export const isRecordsRestartPending = signal.isPending;
/** 重新開始的工作區已顯示後清除，之後的返回與重新整理照常還原。 */
export const finishRecordsRestart = signal.finish;
export const subscribeRecordsRestart = signal.subscribe;
export const recordsRestartVersion = signal.version;
