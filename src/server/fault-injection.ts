// 測試環境的寫入故障開關。可設定第 N 次呼叫 takeWriteFault() 時回報故障；
// 哪個操作呼叫它、失敗後的回應，由各 Feature phase 的寫入流程決定。
const state = globalThis as unknown as { __ledgerWriteFaultRemaining?: number };

export function armWriteFault(failOnWrite = 1): void {
  if (!Number.isSafeInteger(failOnWrite) || failOnWrite < 1) {
    throw new RangeError("故障注入次數必須是正整數");
  }
  state.__ledgerWriteFaultRemaining = failOnWrite;
}

export function clearWriteFault(): void {
  state.__ledgerWriteFaultRemaining = undefined;
}

export function isWriteFaultArmed(): boolean {
  return state.__ledgerWriteFaultRemaining !== undefined;
}

export function takeWriteFault(): boolean {
  if (!isWriteFaultArmed()) return false;
  const remaining = state.__ledgerWriteFaultRemaining!;
  if (remaining > 1) {
    state.__ledgerWriteFaultRemaining = remaining - 1;
    return false;
  }
  clearWriteFault();
  return true;
}
