// 伺服器一啟動就檢查測試模式與資料庫設定（005）。只在 Node runtime 檢查，避免 edge 打包 process.exit。
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
