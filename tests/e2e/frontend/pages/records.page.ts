import { LedgerPage } from "./ledger-page";
import type { Locator } from "@playwright/test";

// 所有紀錄（ui/ui-plan.md 對應雛形見各 Feature phase）。
// 月曆的定位依 specs/plans/002-calendar-view/ui/ui-plan.md 的 Accessibility 一節。
export class RecordsPage extends LedgerPage {
  protected path(): string {
    return "/records";
  }

  get filterChips(): Locator {
    return this.page.locator('[data-testid="record-filter-chip"], [data-testid="filter-chip"]');
  }

  async filterChipLabels(): Promise<string[]> {
    return (await this.filterChips.allTextContents()).map((label) => label.trim());
  }

  /** 合計列旁的檢視切換：「列表」或「月曆」。 */
  /** 檢視方式是 Mantine SegmentedControl：選項為 radio（input 隱藏，點擊用 chooseMantineRadio）。 */
  viewToggle(name: "列表" | "月曆"): Locator {
    return this.page.getByRole("radiogroup", { name: "檢視方式" }).getByRole("radio", { name, exact: true });
  }

  /** 月曆群組；month 為 `YYYY-MM`，可存取名稱為「2026 年 11 月月曆」。 */
  calendar(month: string): Locator {
    return this.page.getByRole("group", { name: `${monthLabel(month)}月曆`, exact: true });
  }

  /** 目前畫面上任一月份的月曆群組。 */
  get anyCalendar(): Locator {
    return this.page.getByRole("group", { name: /^\d{4} 年 \d{1,2} 月月曆$/ });
  }

  /** 該月的日期格按鈕；date 為 `YYYY-MM-DD`，可存取名稱以「11月5日，」開頭。 */
  dayCell(date: string): Locator {
    const [, month, day] = date.split("-").map(Number);
    return this.anyCalendar.getByRole("button", { name: new RegExp(`^${month}月${day}日，`) });
  }

  /** 月曆內所有屬於本月的日期格（補位格不可點、不在無障礙樹上）。 */
  get dayCells(): Locator {
    return this.anyCalendar.getByRole("button", { name: /^\d{1,2}月\d{1,2}日，/ });
  }

  /** 當天明細區。 */
  get dayDetail(): Locator {
    return this.page.getByRole("region", { name: "當天紀錄" });
  }

  /** 當天明細的標題，例如「11 月 25 日（三）」。 */
  get dayDetailHeading(): Locator {
    return this.dayDetail.getByRole("heading").first();
  }

  /** 退款列的連結「退款・{原消費項目}」；scope 預設整頁，可傳入當天明細。 */
  refundRow(title: string, scope?: Locator): Locator {
    return (scope ?? this.page.getByRole("main")).getByRole("link", { name: `退款・${title}`, exact: true });
  }
}

function monthLabel(month: string): string {
  const [year, value] = month.split("-");
  return `${year} 年 ${Number(value)} 月`;
}
