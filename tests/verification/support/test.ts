import { test as base, type Browser, type BrowserContextOptions } from "@playwright/test";

// 專項驗證共用的時鐘：瀏覽器與測試程序的「今天」都和測試伺服器的預設時間一致（src/shared/server/clock.ts），
// 結果才不會隨真實日期改變。只固定 Date，計時器照常跑。
export const TEST_NOW = "2026-11-25T10:00:00+08:00";
export const TEST_TODAY = TEST_NOW.slice(0, 10);
export const TEST_MONTH = TEST_NOW.slice(0, 7);

/** 測試自己開 context 時用這個，不直接呼叫 browser.newContext。 */
export async function newTestContext(browser: Browser, options?: BrowserContextOptions) {
  const context = await browser.newContext(options);
  await context.clock.setFixedTime(new Date(TEST_NOW));
  return context;
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await context.clock.setFixedTime(new Date(TEST_NOW));
    // Playwright 的 use，不是 React hook。
    // eslint-disable-next-line react-hooks/rules-of-hooks
    await use(context);
  },
});
