// 畫面跟伺服器要資料的唯一入口：查看對方帳本、登入過期、逾時與錯誤訊息都在這裡處理，元件不直接呼叫 fetch（ESLint 會擋）。

export type ApiFailure = {
  ok: false;
  /** HTTP 狀態；沒收到回應（斷線、逾時、取消）時為 0。 */
  status: number;
  /** 伺服器回的錯誤代碼與說明；沒有時為 null。 */
  code: string | null;
  message: string | null;
  timedOut: boolean;
};
/** 成功時 data 是回應內容；回應沒有內容或不是 JSON 時為 null。 */
export type ApiResult<T> = { ok: true; status: number; data: T | null } | ApiFailure;

export type ApiOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** 物件會轉成 JSON；字串視為已經轉好的 JSON；檔案用 FormData。 */
  body?: object | string;
  /** 目標目前的版本，避免蓋掉別處剛改的內容。 */
  version?: number;
  /** 重送同一把鍵不會重複記帳，見 idempotency-key.ts。 */
  idempotencyKey?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export const CONNECTION_FAILED_MESSAGE = "連線失敗，這次沒有存到。請再試一次。";

// 由版面設定，只在瀏覽器裡用。
let viewingLedgerId: string | null = null;
let onSignedOut: () => void = () => {};

/** 正在查看對方帳本時傳入對方的帳本識別；回到自己的帳本時傳 null。 */
export function setViewingLedger(ledgerId: string | null) { viewingLedgerId = ledgerId; }

/** 登入過期時要做的事；各頁只會顯示載入失敗，重試也不會成功，所以集中處理。 */
export function setSignedOutHandler(handler: () => void) { onSignedOut = handler; }

/** 查看期間一律帶對方的帳本；萬一有寫入漏擋，伺服器會拒絕，不會寫進自己的帳本。互相查看本身的端點屬於自己的帳號，不帶。 */
function withViewingLedger(path: string) {
  if (!viewingLedgerId || path.startsWith("/api/v1/partner")) return path;
  return `${path}${path.includes("?") ? "&" : "?"}ledgerId=${encodeURIComponent(viewingLedgerId)}`;
}

/** 送出請求並用 read 讀內容；逾時或取消（包含讀內容途中）時 response 為 null。 */
async function request<R>(path: string, { method = "GET", body, version, idempotencyKey, signal, timeoutMs }: ApiOptions, read: (response: Response) => Promise<R>) {
  const headers: Record<string, string> = {};
  if (body && !(body instanceof FormData)) headers["content-type"] = "application/json";
  if (version !== undefined) headers["if-match"] = String(version);
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  // 不用 AbortSignal.any：較舊的 iPhone 沒有。
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener("abort", cancel);
  let timedOut = false;
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => { timedOut = !controller.signal.aborted; cancel(); }, timeoutMs);
  try {
    const response = await fetch(withViewingLedger(path), {
      method, headers, signal: controller.signal,
      ...(method === "GET" ? { cache: "no-store" as const } : {}),
      ...(body ? { body: typeof body === "string" || body instanceof FormData ? body : JSON.stringify(body) } : {}),
    }).catch(() => null);
    if (response?.status === 401) onSignedOut();
    const content = response ? await read(response).catch(() => null) : null;
    return { response: controller.signal.aborted ? null : response, content, timedOut };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

/** 呼叫 API。不會丟出例外，斷線與逾時也以 ok: false 回傳。 */
export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<ApiResult<T>> {
  const { response, content, timedOut } = await request(path, options, (item) => item.json());
  if (!response) return { ok: false, status: 0, code: null, message: null, timedOut };
  if (response.ok) return { ok: true, status: response.status, data: content as T | null };
  return { ok: false, status: response.status, code: content?.error?.code ?? null, message: content?.error?.message ?? null, timedOut: false };
}

/** 失敗時要顯示的文字：伺服器的說明優先，其次是這個操作的說明；沒收到回應時說明連線失敗。 */
export function failureText(failure: ApiFailure, fallback: string, connection = CONNECTION_FAILED_MESSAGE) {
  return failure.status === 0 ? connection : failure.message ?? fallback;
}

/** 下載完整備份；成功時瀏覽器會存成檔案。 */
export async function downloadBackup(): Promise<boolean> {
  const { response, content: blob } = await request("/api/v1/backup", {}, (item) => item.blob());
  if (!response?.ok || !blob) return false;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "personal-ledger-backup.json";
  anchor.click();
  URL.revokeObjectURL(url);
  return true;
}
