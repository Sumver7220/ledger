// 產生未簽章的「日常記帳」捷徑檔：npm run build:shortcut
// 產生後在 Mac 上執行 `shortcuts sign --mode anyone --input ledger.unsigned.shortcut --output 日常記帳.shortcut`。
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildLedgerShortcut } from "./ledger-shortcut";
import { toPlistXml } from "./plist";

const output = resolve("build/shortcut/ledger.unsigned.shortcut");
mkdirSync(resolve("build/shortcut"), { recursive: true });
writeFileSync(output, toPlistXml(buildLedgerShortcut()), "utf8");
console.log(`已產生未簽章的捷徑檔：${output}`);
console.log("下一步在 Mac 的終端機執行：");
console.log("  shortcuts sign --mode anyone --input ledger.unsigned.shortcut --output 日常記帳.shortcut");
