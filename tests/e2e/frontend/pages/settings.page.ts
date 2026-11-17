import { LedgerPage } from "./ledger-page";

// 設定（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class SettingsPage extends LedgerPage {
  protected path(): string {
    return "/settings";
  }
}
