import { AnalysisWorkspace } from "@/features/reports/ui/analysis-workspace";
import { currentTaipeiMonth } from "@/shared/server/clock";

export const instant = false;

export default async function Page({ searchParams }: PageProps<"/analysis">) {
  const params = await searchParams;
  // 原樣轉成查詢字串（含重複參數），由 analysis-url 統一解析與正規化；重複的日期參數要能被判定為不正確。
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) search.append(key, item);
  }
  return <AnalysisWorkspace initialSearch={search.toString()} serverMonth={currentTaipeiMonth()} />;
}
