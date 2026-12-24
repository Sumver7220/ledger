import { readFileSync } from "node:fs";
import path from "node:path";
import { parseChangelog } from "@/features/settings/domain/changelog";

// 內容在建置時就固定，模組載入時讀一次即可（Cache Components 會把結果放進靜態外殼）。
export const releases = parseChangelog(readFileSync(path.join(process.cwd(), "CHANGELOG.md"), "utf8"));
export const currentVersion = releases[0]?.version ?? "";
