import type { Locator, Page } from "@playwright/test";
import { PAGE_PATHS } from "./index";

// 窄螢幕驗收共用的列表定位與列操作，讓版面步驟不必重複知道各頁 DOM 結構。
export class NarrowLayoutPage {
  constructor(readonly page: Page) {}

  get recordRows(): Locator {
    return this.page.locator(".records-panel .record-list .record-row");
  }

  get recordsList(): Locator {
    return this.page.locator(".records-panel .record-list");
  }

  get debtRows(): Locator {
    return this.page.locator(".debt-row");
  }

  get mainNavigation(): Locator {
    return this.page.getByRole("navigation", { name: "主要導覽" });
  }

  rowsFor(path: string): Locator {
    if (path === PAGE_PATHS["所有紀錄"]) return this.recordRows;
    if (path === PAGE_PATHS["往來款"]) return this.debtRows;
    throw new Error(`「${path}」沒有窄螢幕列表`);
  }

  operationButtonsFor(path: string): Locator {
    // 所有紀錄的列沒有按鈕（2026-11-22），操作是整列連到明細頁，所以量整列。
    if (path === PAGE_PATHS["所有紀錄"]) {
      return this.page.locator(".records-panel .record-list .record-row:has(.record-main a)");
    }
    if (path === PAGE_PATHS["往來款"]) {
      return this.page.locator(".debt-row button");
    }
    throw new Error(`「${path}」沒有窄螢幕列表操作`);
  }

  async openDetail(row: Locator, expectedDetailPath: string): Promise<void> {
    // 明細連結會帶返回目標 from（F07），只比對路徑。
    const detailLink = row.locator(`a[href="${expectedDetailPath}"], a[href^="${expectedDetailPath}?"]`);
    await detailLink.click();
  }
}
