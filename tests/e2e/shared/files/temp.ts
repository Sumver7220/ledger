import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

// 合成檔案落在 web/test-results/fixtures-files/，scenario 結束後清除。
const TEMP_ROOT = path.resolve(__dirname, "../../../../test-results/fixtures-files");

export function writeTempFile(fileName: string, content: string | Buffer): string {
  mkdirSync(TEMP_ROOT, { recursive: true });
  const filePath = path.join(TEMP_ROOT, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${fileName}`);
  writeFileSync(filePath, content);
  return filePath;
}

export function cleanupTempFiles(): void {
  rmSync(TEMP_ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
