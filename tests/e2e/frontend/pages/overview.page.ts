import { LedgerPage } from "./ledger-page";
import type { Locator } from "@playwright/test";

// 總覽（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class OverviewPage extends LedgerPage {
  protected path(): string {
    return "/overview";
  }

  get currentMonthDescription(): Locator {
    return this.page.locator(".month-picker strong");
  }

  get previousMonthButton(): Locator {
    return this.page.getByRole("button", { name: "上一個月", exact: true });
  }

  get returnToMonthButton(): Locator {
    return this.page.getByRole("button", { name: "回到本月", exact: true });
  }
}
