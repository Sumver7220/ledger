import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { threadId } from "node:worker_threads";

// 合成檔案落在 test-results/fixtures-files/ 底下，scenario 結束後清除。
// 每個程序與執行緒各用一個資料夾，同時執行的測試才不會清掉彼此的檔案。
const TEMP_ROOT = path.resolve(__dirname, `../../../../test-results/fixtures-files/${process.pid}-${threadId}`);

export function writeTempFile(fileName: string, content: string | Buffer): string {
  mkdirSync(TEMP_ROOT, { recursive: true });
  const filePath = path.join(TEMP_ROOT, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${fileName}`);
  writeFileSync(filePath, content);
  return filePath;
}

export function cleanupTempFiles(): void {
  rmSync(TEMP_ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
