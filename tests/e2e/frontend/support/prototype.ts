import { createHash } from "node:crypto";
import path from "node:path";
import type { BrowserContext, Page } from "@playwright/test";

// prototype/index.html 原型（只讀，不修改）。在同一 browser context 以獨立 origin 提供，
// 讓原型的 localStorage 與正式版網站分開，可前後比對是否被改動。
const PROTOTYPE_FILE = path.resolve(__dirname, "../../../fixtures/prototype/index.html");
export const PROTOTYPE_URL = "http://prototype.test/index.html";

export async function openPrototype(context: BrowserContext): Promise<Page> {
  await context.route("http://prototype.test/**", (route) =>
    route.fulfill({ path: PROTOTYPE_FILE, contentType: "text/html; charset=utf-8" }),
  );
  const page = await context.newPage();
  await page.goto(PROTOTYPE_URL);
  return page;
}

/** 寫入原型 localStorage 的鍵值（例如 `daily-ledger-tx`）；內容由各句 stepdef 決定。 */
export async function writePrototypeStorage(page: Page, entries: Record<string, string>): Promise<void> {
  await page.evaluate((items) => {
    for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value);
  }, entries);
}

/** 原型 localStorage 全部內容（依鍵排序）的 SHA-256。 */
export async function prototypeStorageHash(page: Page): Promise<string> {
  const entries = await page.evaluate(() =>
    Object.keys(localStorage)
      .sort()
      .map((key) => [key, localStorage.getItem(key)]),
  );
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}
