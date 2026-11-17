import type { Page } from "@playwright/test";
import { LedgerPage } from "./ledger-page";

// 往來明細（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class BalancePage extends LedgerPage {
  constructor(page: Page, readonly debtId: string) {
    super(page);
  }

  protected path(): string {
    return `/balances/${this.debtId}`;
  }
}
