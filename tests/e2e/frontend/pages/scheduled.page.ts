import type { Locator } from "@playwright/test";
import { LedgerPage } from "./ledger-page";

// 固定與分期（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class ScheduledPage extends LedgerPage {
  protected path(): string {
    return "/scheduled";
  }

  monthField(): Locator {
    return this.page.getByLabel("查看月份", { exact: true });
  }

  createForm(kind: "固定支出" | "分期"): Locator {
    return this.page.getByRole("region", { name: `新增${kind}`, exact: true });
  }

  createButton(kind: "固定支出" | "分期"): Locator {
    return this.page.getByText(`新增${kind}`, { exact: true });
  }

  pendingPeriod(planName: string, month: string, status: "待處理" | "已入帳"): Locator {
    return this.page.locator(`article.plan-period-row[data-period-month="${month}"]`)
      .filter({ hasText: planName })
      .filter({ hasText: status });
  }

  linkPicker(): Locator {
    return this.page.getByLabel(/選擇要連結的支出/).and(this.page.locator("input"));
  }

  planCard(planName: string): Locator {
    return this.page.locator("article.plan-row").filter({ hasText: planName });
  }
}
