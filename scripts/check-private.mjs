// 專案公開後，推送的檔案與 commit 訊息任何人都看得到，所以先擋下密碼、金鑰、電腦路徑、區網 IP 與真實信箱。
// 用法：
//   node scripts/check-private.mjs                       檢查目前版控裡的所有檔案
//   node scripts/check-private.mjs --push <遠端> <本機>   檢查這次要推送的每個 commit（新增的內容與訊息）
// 不想寫進專案的私人字詞，一行一個放在 .git/info/private-words，只留在這台電腦。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const EXAMPLE_DOMAIN = /(^|[.@])(example\.(com|net|org|invalid|test)|test\.local|users\.noreply\.github\.com)$/i;
const RULES = [
  { name: "私鑰", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: "金鑰", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|npg_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{24,}|vcp_[A-Za-z0-9]{20,})/g },
  { name: "資料庫密碼", pattern: /postgres(?:ql)?:\/\/[^\s:@/"'`]+:([^\s@"'`]+)@(?!localhost\b|127\.0\.0\.1\b|[\w.-]*\bexample\.)[^\s"'`]+/gi, skip: (match) => /[<$*]|\.\.\./.test(match) },
  { name: "電腦路徑", pattern: /\b[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[^\s\\/"'`<>|]+|(?<![\w.])\/(?:Users|home)\/[a-z][\w.-]+\//g },
  { name: "區網 IP", pattern: /\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g },
  { name: "信箱", pattern: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, skip: (match) => EXAMPLE_DOMAIN.test(match) },
];

/** 找出一段文字裡不該公開的內容；words 是只存在這台電腦的私人字詞。 */
export function findPrivate(text, words = []) {
  const found = [];
  for (const { name, pattern, skip } of RULES) {
    for (const [match] of text.matchAll(pattern)) if (!skip?.(match)) found.push({ name, match });
  }
  const lower = text.toLowerCase();
  for (const word of words) if (lower.includes(word.toLowerCase())) found.push({ name: "私人字詞", match: word });
  return found;
}

const git = (...args) => execFileSync("git", ["-c", "core.quotepath=off", ...args], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
// 套件清單裡有作者信箱與雜湊值，都是公開資料。
const SKIPPED_FILES = /(^|\/)package-lock\.json$/;

function* trackedLines() {
  for (const file of git("ls-files", "-z").split("\0")) {
    if (!file || SKIPPED_FILES.test(file) || !existsSync(file)) continue;
    const content = readFileSync(file);
    if (content.includes(0)) continue;
    for (const [index, line] of content.toString("utf8").split("\n").entries()) yield { where: `${file}:${index + 1}`, line };
  }
}

function* pushedLines(remoteSha, localSha) {
  const isNew = /^0+$/.test(remoteSha);
  const range = isNew ? [localSha, "--not", "--remotes"] : [`${remoteSha}..${localSha}`];
  const commits = git("rev-list", ...range).split("\n").filter(Boolean);
  for (const commit of commits) {
    const short = commit.slice(0, 7);
    for (const line of git("show", "-s", "--format=%an <%ae>%n%B", commit).split("\n")) yield { where: `${short} 的訊息`, line };
    let file = "";
    let inHunk = false;
    // -m 讓合併時手動改的內容也檢查得到。
    for (const line of git("show", "-m", "--first-parent", "--format=", "--unified=0", "--no-color", "--no-ext-diff", commit).split("\n")) {
      if (line.startsWith("diff --git ")) { inHunk = false; continue; }
      if (!inHunk && line.startsWith("+++ ")) { file = line.replace(/^\+\+\+ (?:b\/)?/, "").trim(); continue; }
      if (line.startsWith("@@")) { inHunk = true; continue; }
      if (inHunk && line.startsWith("+") && !SKIPPED_FILES.test(file)) yield { where: `${short} ${file}`, line: line.slice(1) };
    }
  }
}

function privateWords() {
  const file = path.join(git("rev-parse", "--git-common-dir").trim(), "info", "private-words");
  return existsSync(file) ? readFileSync(file, "utf8").split(/\r?\n/).map((word) => word.trim()).filter((word) => word && !word.startsWith("#")) : [];
}

function main() {
  const [mode, remoteSha, localSha] = process.argv.slice(2);
  const words = privateWords();
  const problems = [];
  for (const { where, line } of mode === "--push" ? pushedLines(remoteSha, localSha) : trackedLines()) {
    for (const { name, match } of findPrivate(line, words)) problems.push(`${where}  ${name}：${match.slice(0, 12)}${match.length > 12 ? "…" : ""}`);
  }
  if (problems.length === 0) return;
  console.error(`有 ${problems.length} 處不該公開的內容：\n${problems.slice(0, 40).join("\n")}`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
