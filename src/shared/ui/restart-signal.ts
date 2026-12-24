/**
 * 主導覽的「重新開始」訊號（F07 第 11.2 節的機制，N01 起分析頁也使用）。
 *
 * bfcacheId 只在 push／replace 建立新區段時改變：同頁（只差查詢字串）導覽不會變，
 * 所以主導覽在點擊時明確標記，工作區據此忽略舊網址參數並以新的 key 重建。
 * 每個頁面各自建立一個訊號，版本與「待處理」狀態互不影響（records 的重新開始不會重設分析頁，反之亦然）。
 * 只在通過未儲存確認後才呼叫 request；確認被取消時不呼叫，因此不會殘留訊號。
 */
export function createRestartSignal() {
  let version = 0;
  let pending = false;
  const listeners = new Set<() => void>();
  return {
    /** 主導覽確定前往該頁時呼叫（已通過未儲存確認）。 */
    request() {
      version += 1;
      pending = true;
      for (const listener of listeners) listener();
    },
    /** 工作區建立時讀取：這次是否為主導覽的重新開始。 */
    isPending: () => pending,
    /** 重新開始的工作區已顯示後清除，之後的返回與重新整理照常還原。 */
    finish() {
      pending = false;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    version: () => version,
  };
}
