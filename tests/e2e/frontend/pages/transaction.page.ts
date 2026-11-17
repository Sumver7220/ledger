import type { Page } from "@playwright/test";
import { LedgerPage } from "./ledger-page";

// 交易明細（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class TransactionPage extends LedgerPage {
  constructor(page: Page, readonly transactionId: string) {
    super(page);
  }

  protected path(): string {
    return `/records/${this.transactionId}`;
  }
}
