// 以大寫磁碟代號的工作目錄啟動 vitest。
// Windows 上 VS Code 的終端機常給小寫 d:\，vitest 5 會把同一個模組以 d:\ 與 D:\ 載入兩份，
// 每個測試檔都在 describe 出錯（Cannot read properties of undefined (reading 'config')）。
// 在設定檔裡改 root 或 chdir 都來不及，只能用正確的路徑重新啟動。
import { spawnSync } from "node:child_process";
import path from "node:path";

const cwd = process.cwd().replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const cli = path.join(cwd, "node_modules", "vitest", "vitest.mjs");
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { cwd, stdio: "inherit" });
process.exit(result.status ?? 1);
