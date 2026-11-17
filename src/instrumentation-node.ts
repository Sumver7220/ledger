import { resolveDatabaseUrl } from "@/server/db/database-url";

// 設定錯誤時直接結束程序：若只拋出錯誤，Next 仍會繼續監聽並讓每個請求回 500，看起來像是起來了但壞掉。
try {
  resolveDatabaseUrl();
} catch (error) {
  console.error(`[啟動檢查] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
