import { Formatter } from "@cucumber/cucumber";

// 一個情境都沒跑（例如篩選條件打錯）時讓測試失敗，不能當成通過。
// 並行時每個 worker 只知道自己跑了幾個，所以在彙整結果的這一端檢查。
export default class RequireScenarios extends Formatter {
  constructor(options) {
    super(options);
    this.executed = 0;
    options.eventBroadcaster.on("envelope", (envelope) => {
      if (envelope.testCaseStarted) this.executed++;
    });
  }

  async finished() {
    this.log(`${this.executed}\n`);
    await super.finished();
    if (this.executed === 0) throw new Error("沒有執行任何後端情境，請檢查篩選條件。");
  }
}
