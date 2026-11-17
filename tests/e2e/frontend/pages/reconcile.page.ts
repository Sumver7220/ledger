import { LedgerPage } from "./ledger-page";
import type { Locator } from "@playwright/test";

// 帳單對帳（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class ReconcilePage extends LedgerPage {
  private readonly basePath = "/reconcile";

  protected path(): string {
    return this.basePath;
  }

  batchPath(batchId: string): string {
    return `${this.basePath}?batch=${encodeURIComponent(batchId)}`;
  }

  async gotoBatch(batchId: string): Promise<void> {
    await this.page.goto(this.batchPath(batchId));
  }

  row(description: string, within: Locator = this.rows): Locator {
    return within.locator(".row").filter({ hasText: description });
  }

  get rows(): Locator {
    return this.page.getByRole("region", { name: "處理帳單列", exact: true });
  }
}
