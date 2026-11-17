import { LedgerPage } from "./ledger-page";

// 分析（ui/ui-plan.md 對應雛形見各 Feature phase）。
export class AnalysisPage extends LedgerPage {
  protected path(): string {
    return "/analysis";
  }
}
