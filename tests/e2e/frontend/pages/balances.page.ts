import { LedgerPage } from "./ledger-page";

// 往來款（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class BalancesPage extends LedgerPage {
  protected path(): string {
    return "/balances";
  }
}
