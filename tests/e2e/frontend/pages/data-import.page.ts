import { expect, type Locator, type Response } from "@playwright/test";
import { LedgerPage } from "./ledger-page";

export class DataImportPage extends LedgerPage {
  protected path(): string {
    return "/settings/import";
  }

  async gotoPrototype(): Promise<void> {
    await this.page.goto(`${this.path()}?kind=prototype`);
  }

  get prototypeBackupInput(): Locator {
    return this.page.locator('input[type="file"]');
  }

  get previewHeading(): Locator {
    return this.page.getByRole("heading", { name: "預覽", exact: true });
  }

  get budgetMonthInput(): Locator {
    return this.page.getByLabel(/共用預算.*要套用到哪個月份/);
  }

  planGroup(kind: "固定支出" | "分期", name: string): Locator {
    return this.page.getByRole("group", { name: `${kind}「${name}」` });
  }

  async uploadPrototypeBackup(filePath: string): Promise<Response> {
    const responsePromise = this.page.waitForResponse((response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/data-imports",
    );
    await this.prototypeBackupInput.setInputFiles(filePath);
    await this.page.getByRole("button", { name: "上傳並預覽", exact: true }).click();
    return responsePromise;
  }

  async saveChoice(fill: () => Promise<void>): Promise<Response> {
    const responsePromise = this.page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "PUT" && /\/api\/v1\/data-imports\/[^/]+\/choices$/.test(url.pathname);
    });
    await fill();
    return responsePromise;
  }

  async expectPreview(): Promise<void> {
    await expect(this.previewHeading).toBeVisible();
  }
}
