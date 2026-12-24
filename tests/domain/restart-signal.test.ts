import { describe, expect, it } from "vitest";
import { createRestartSignal } from "../../src/shared/ui/restart-signal";
import { finishRecordsRestart, isRecordsRestartPending, recordsRestartVersion, requestRecordsRestart } from "../../src/shared/ui/records-restart";
import { analysisRestartVersion, finishAnalysisRestart, isAnalysisRestartPending, requestAnalysisRestart } from "../../src/shared/ui/analysis-restart";

describe("主導覽重新開始訊號", () => {
  it("request 增加版本並標記待處理、通知訂閱者；finish 只清除待處理", () => {
    const signal = createRestartSignal();
    let notified = 0;
    const unsubscribe = signal.subscribe(() => { notified += 1; });
    expect([signal.version(), signal.isPending()]).toEqual([0, false]);
    signal.request();
    expect([signal.version(), signal.isPending(), notified]).toEqual([1, true, 1]);
    signal.finish();
    expect([signal.version(), signal.isPending()]).toEqual([1, false]);
    unsubscribe();
    signal.request();
    expect(notified).toBe(1);
  });

  it("所有紀錄與分析各自一個訊號，互不重設", () => {
    const records = recordsRestartVersion();
    const analysis = analysisRestartVersion();
    requestAnalysisRestart();
    expect(isAnalysisRestartPending()).toBe(true);
    expect(isRecordsRestartPending()).toBe(false);
    expect(recordsRestartVersion()).toBe(records);
    finishAnalysisRestart();
    requestRecordsRestart();
    expect(isRecordsRestartPending()).toBe(true);
    expect(isAnalysisRestartPending()).toBe(false);
    expect(analysisRestartVersion()).toBe(analysis + 1);
    finishRecordsRestart();
  });

  it("沒有呼叫 request（例如未存確認被取消）就不會留下待處理訊號", () => {
    const signal = createRestartSignal();
    expect(signal.isPending()).toBe(false);
    expect(signal.version()).toBe(0);
  });
});
