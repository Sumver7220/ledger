import type { Page } from "@playwright/test";

// page object 基底：只負責前往頁面；元素一律以可存取名稱（role + name）定位，
// 各畫面的元素在對應 Feature phase 依雛形補上。
export abstract class LedgerPage {
  constructor(readonly page: Page) {}

  protected abstract path(): string;

  async goto(): Promise<void> {
    await this.page.goto(this.path());
  }
}
