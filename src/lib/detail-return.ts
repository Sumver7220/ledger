/**
 * 交易明細的返回目標（F07）。
 *
 * 進入明細的站內連結把出發頁的網址放在 `from` 參數；明細頁只接受這裡列出的本站頁面，
 * 驗證後的同一個值用於返回連結、刪除後導覽，避免把外部或未允許的網址交給 router。
 */

const ORIGIN = "https://ledger.invalid";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 控制字元與反斜線：瀏覽器會把反斜線當成斜線，`/\evil.example` 可能被解讀成外部網址。
const UNSAFE = /[\u0000-\u001f\u007f\\]/;

type ReturnPage = { label: string };
const PAGES: Record<string, ReturnPage> = {
  "/records": { label: "所有紀錄" },
  "/overview": { label: "本月總覽" },
  "/balances": { label: "往來款" },
  "/scheduled": { label: "固定與分期" },
  "/reconcile": { label: "帳單對帳" },
};

function pageOf(pathname: string): ReturnPage | null {
  if (Object.hasOwn(PAGES, pathname)) return PAGES[pathname]!;
  const debt = /^\/balances\/([^/]+)$/.exec(pathname);
  return debt && UUID.test(debt[1]!) ? PAGES["/balances"]! : null;
}

/** 共用的站內路徑檢查：只收以單一斜線開頭、沒有控制字元／反斜線、解析後仍在本站的路徑。 */
function parseSafePath(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || UNSAFE.test(raw)) return null;
  try {
    const url = new URL(raw, ORIGIN);
    return url.origin === ORIGIN ? url : null;
  } catch {
    return null;
  }
}

/** 驗證 `from`：只接受本站允許的頁面，回傳正規化後的「路徑＋查詢字串」，否則 null。 */
export function parseReturnTarget(raw: unknown): string | null {
  const url = parseSafePath(raw);
  if (!url || !pageOf(url.pathname)) return null;
  return `${url.pathname}${url.search}`;
}

// 返回分析（N01 returnTo）只帶分析頁自己的網址狀態；其他參數一律丟掉，不夾帶到 router。
const ANALYSIS_PARAMS = new Set(["month", "by", "sort", "all", "view", "fromMonth", "toMonth"]);

/**
 * 驗證紀錄頁的 `returnTo`：只接受精確路徑 `/analysis`，查詢只保留白名單參數（順序不變），否則 null。
 * 參數值的合法性由分析頁自己解析（不正確時顯示提示），這裡只負責不讓外站或其他頁面混進來。
 */
export function parseAnalysisReturn(raw: unknown): string | null {
  const url = parseSafePath(raw);
  if (!url || url.pathname !== "/analysis") return null;
  const params = new URLSearchParams();
  for (const [key, value] of url.searchParams) if (ANALYSIS_PARAMS.has(key)) params.append(key, value);
  const query = params.toString();
  return query ? `/analysis?${query}` : "/analysis";
}

/** 返回連結顯示的頁名（依主導覽名稱）。 */
export function returnTargetLabel(target: string): string {
  return pageOf(new URL(target, ORIGIN).pathname)?.label ?? PAGES["/records"]!.label;
}

/** 沒有有效 `from` 時：回交易所在月份的所有紀錄；交易還沒載入時回所有紀錄。 */
export function defaultReturnTarget(transactionDate?: string | null): string {
  const month = transactionDate?.slice(0, 7);
  return month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? `/records?month=${month}` : "/records";
}

/** 進入明細的網址：帶上出發頁，修改入口另加 edit=1。 */
export function detailHref(transactionId: string, from?: string | null, options: { edit?: boolean } = {}): string {
  const params = new URLSearchParams();
  if (options.edit) params.set("edit", "1");
  const target = parseReturnTarget(from);
  if (target) params.set("from", target);
  const query = params.toString();
  return `/records/${encodeURIComponent(transactionId)}${query ? `?${query}` : ""}`;
}
