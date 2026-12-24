type Env = Record<string, string | undefined>;

// 測試模式（LEDGER_TEST=1）會打開 /api/test/**、固定時鐘、故障注入並關閉登入次數限制，
// 所以正式環境（next build／next start 的 NODE_ENV=production）帶這個變數時直接拒絕，不默默關掉（005）。
export function isTestMode(env: Env = process.env): boolean {
  if (env.LEDGER_TEST !== "1") return false;
  if (env.NODE_ENV === "production") {
    throw new Error("正式環境不可開啟測試模式：NODE_ENV=production 時請移除 LEDGER_TEST。");
  }
  return true;
}

// 測試模式只接受 TEST_DATABASE_URL，缺少時直接失敗，禁止退回正式連線。
// 測試每個情境開頭會清空資料表，所以 TEST_DATABASE_URL 和 DATABASE_URL 指向同一個資料庫時也拒絕。
export function resolveDatabaseUrl(env: Env = process.env): string {
  if (isTestMode(env)) {
    const url = env.TEST_DATABASE_URL;
    if (!url) throw new Error("LEDGER_TEST=1 但未設定 TEST_DATABASE_URL；測試不得連到 DATABASE_URL。");
    if (env.DATABASE_URL && sameDatabase(url, env.DATABASE_URL)) {
      throw new Error("TEST_DATABASE_URL 與 DATABASE_URL 是同一個資料庫；測試會清空資料，請改用獨立的測試資料庫。");
    }
    return url;
  }
  const url = env.DATABASE_URL;
  if (!url) throw new Error("未設定 DATABASE_URL。");
  return url;
}

// 以主機、port 與資料庫名稱判斷；帳號、密碼與查詢參數不影響是不是同一個資料庫。
function sameDatabase(a: string, b: string): boolean {
  const key = (raw: string) => {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    return `${host === "127.0.0.1" || host === "[::1]" ? "localhost" : host}:${url.port || "5432"}${decodeURIComponent(url.pathname)}`;
  };
  return key(a) === key(b);
}
