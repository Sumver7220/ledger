import type { Locator, Page } from "@playwright/test";
import { LedgerPage } from "./ledger-page";

// 預算（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class BudgetPage extends LedgerPage {
  constructor(page: Page, readonly month: string) {
    super(page);
  }

  protected path(): string {
    return `/budgets/${this.month}`;
  }

  static fromCurrent(page: Page): BudgetPage {
    const pathname = new URL(page.url()).pathname;
    const month = pathname.match(/^\/budgets\/(\d{4}-\d{2})$/)?.[1];
    if (!month) throw new Error(`目前路徑「${pathname}」不是月份預算頁`);
    return new BudgetPage(page, month);
  }

  categoryRow(name: string): Locator {
    return this.page.locator(".budget-category-row").filter({
      has: this.page.locator("strong").getByText(name, { exact: true }),
    });
  }

  categoryBudgetField(name: string): Locator {
    return this.page.getByLabel(name, { exact: true });
  }

  totalPanel(): Locator {
    return this.page.locator(".budget-total-panel");
  }

  incomeMetric(label: string): Locator {
    return this.page.locator(".budget-income-grid > div").filter({
      has: this.page.getByText(label, { exact: true }),
    });
  }

  upcomingInstallmentsPanel(): Locator {
    return this.page.getByRole("heading", { name: "預計支出", exact: true }).locator("xpath=ancestor::article[1]");
  }
}
