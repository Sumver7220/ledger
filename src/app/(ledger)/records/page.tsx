import { RecordsWorkspace } from "@/features/reports/ui/records-workspace";
import { parseRecordsChannel } from "@/shared/ui/entry-channel";
import { parseAnalysisReturn } from "@/shared/ui/detail-return";

export const instant = false;

export default async function Page({ searchParams }: PageProps<"/records">) {
  const params = await searchParams;
  const month = typeof params.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
  const recordType = params.recordType === "expense" || params.recordType === "income" || params.recordType === "debt" ? params.recordType : undefined;
  const paymentSourceId = typeof params.paymentSourceId === "string" ? params.paymentSourceId : undefined;
  const query = typeof params.q === "string" ? params.q : undefined;
  const categoryId = typeof params.categoryId === "string" ? params.categoryId : undefined;
  // 前端不提供的來源（csv 等）或亂碼當成沒有篩選，網址會在載入後一併拿掉。
  const channel = parseRecordsChannel(params.channel);
  const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const dateRange = isDate(params.from) && isDate(params.to) ? { from: params.from, to: params.to } : undefined;
  // N01 精確條件（由分析下鑽帶入，篩選面板不提供）：只收單一值；名稱的正規化與其餘格式驗證由伺服器負責。
  const single = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length <= 120 ? value : undefined);
  const merchant = single(params.merchant);
  const exact = {
    merchant,
    noMerchant: !merchant && params.noMerchant === "1",
    title: single(params.title),
    categoryScope: categoryId && params.categoryScope === "direct" ? "direct" as const : undefined,
  };
  // 返回花費分析的導覽脈絡（N01）：只收驗證過的 /analysis，與日期 from／to 分開，不送入紀錄 API。
  const returnTo = parseAnalysisReturn(params.returnTo) ?? undefined;
  return <RecordsWorkspace initialReturnTo={returnTo} initialExact={exact} initialView={params.view === "calendar" ? "calendar" : "list"} initialMonth={params.month === "all" ? "" : month} initialRecordType={recordType} initialPaymentSourceId={paymentSourceId} initialQuery={query} initialCategoryId={categoryId} initialDateRange={dateRange} initialChannel={channel} />;
}
