// 逐頁載入量測：每一頁的整頁載入（TTFB、FCP、LCP、內容就緒）與從側邊欄的站內切換。
// 與功能驗證分開；計時全在瀏覽器內（Navigation Timing、Paint、LCP、rAF 輪詢就緒條件）。
// 「就緒」＝ #main-content 有內容，且畫面上沒有 aria-busy="true" 與 Mantine Skeleton。
// 每頁先暖身一次（伺服器與 HTTP 快取暖機）再量 ROUNDS 輪；另以 CPU 4x 降速量同樣輪數。
// 資料：三個月、每月約 150 筆支出與幾筆收入，一筆借款，量測當月以伺服器時鐘為準。
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release } from "node:os";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";

const SERVER = process.env.PERF_SERVER === "production" ? "production" : "dev";
const OUT = `test-results/performance/page-load-${SERVER}`;
const ROUNDS = Number(process.env.PERF_ROUNDS ?? 3);
const RATES = (process.env.PERF_RATES ?? "1,4").split(",").map(Number);

let cookies: Awaited<ReturnType<BrowserContext["cookies"]>>;
let pages: Array<{ name: string; path: string }> = [];

test.beforeAll(async ({ request }) => {
  test.setTimeout(300_000);
  const email = `page-perf-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "逐頁效能");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: owner.id } })).id;
  const sourceId = settings.defaults.paymentSource!.paymentSourceId;
  const expense = (await prisma.category.findMany({ where: { ledgerId, kind: "expense" }, select: { id: true } })).map((c) => c.id);
  const income = (await prisma.category.findMany({ where: { ledgerId, kind: "income" }, select: { id: true } })).map((c) => c.id);
  const now = new Date();
  const months = [2, 1, 0].map((back) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)); return d.toISOString().slice(0, 7); });
  for (const month of months) {
    const rows = Array.from({ length: 150 }, (_, i) => ({
      ledgerId, kind: "expense" as "expense" | "income", amount: 40 + ((i * 53) % 900), title: `品項 ${i % 60}`, merchant: i % 3 ? `商店 ${i % 25}` : null,
      categoryId: expense[i % expense.length] ?? null, paymentSourceId: sourceId as string | null, paymentMethod: "cash" as "cash" | null, createdVia: "web" as const,
      transactionDate: new Date(`${month}-${String(1 + (i % 20)).padStart(2, "0")}T00:00:00Z`),
    }));
    rows.push(...Array.from({ length: 4 }, (_, i) => ({ ...rows[0]!, kind: "income" as const, amount: 30000 + i * 1000, title: `收入 ${i}`, merchant: null, categoryId: income[i % income.length] ?? null, paymentSourceId: null as string | null, paymentMethod: null as "cash" | null })));
    await prisma.transaction.createMany({ data: rows });
  }
  const counterparty = await prisma.counterparty.create({ data: { ledgerId, name: "朋友" } });
  const debt = await prisma.debt.create({ data: { ledgerId, counterpartyId: counterparty.id, direction: "lent", originalAmount: 1200, occurredOn: new Date(`${months[2]}-03T00:00:00Z`), createdVia: "web" } });
  const record = await prisma.transaction.findFirstOrThrow({ where: { ledgerId, kind: "expense" }, orderBy: { transactionDate: "desc" } });
  pages = [
    { name: "總覽 /overview", path: "/overview" },
    { name: "所有紀錄 /records", path: "/records" },
    { name: "紀錄明細 /records/[id]", path: `/records/${record.id}` },
    { name: "月預算 /budgets/[month]", path: `/budgets/${months[2]}` },
    { name: "固定與分期 /scheduled", path: "/scheduled" },
    { name: "分析 /analysis", path: "/analysis" },
    { name: "帳單對帳 /reconcile", path: "/reconcile" },
    { name: "借還款 /balances", path: "/balances" },
    { name: "借還款明細 /balances/[id]", path: `/balances/${debt.id}` },
    { name: "設定 /settings", path: "/settings" },
    { name: "匯入 /settings/import", path: "/settings/import" },
  ];
  cookies = (await request.storageState()).cookies;
});
test.afterAll(async () => { await prisma.$disconnect(); });

function installObservers() {
  const w = window as unknown as { __lcp: number };
  w.__lcp = 0;
  new PerformanceObserver((list) => { for (const e of list.getEntries()) w.__lcp = Math.max(w.__lcp, e.startTime); }).observe({ type: "largest-contentful-paint", buffered: true });
}
/** Activity 以 display:none 保留離開的頁面，只看目前顯示的那份。 */
const readyCheck = () => {
  const shown = (e: Element) => !e.closest("[style*='display: none']") && !e.closest("[hidden]");
  const main = [...document.querySelectorAll("#main-content")].find(shown);
  if (!main || !main.children.length) return false;
  if ([...document.querySelectorAll('[aria-busy="true"], .mantine-Skeleton-root')].some(shown)) return false;
  return performance.now();
};

type Load = { ttfb: number; fcp: number; lcp: number; dcl: number; ready: number; jsKB: number; totalKB: number; requests: number; api: number };

async function hardLoad(page: Page, path: string): Promise<Load> {
  await page.goto(path, { waitUntil: "commit" });
  const ready = await (await page.waitForFunction(readyCheck, undefined, { polling: "raf", timeout: 60_000 })).jsonValue() as number;
  await page.waitForLoadState("load");
  await page.waitForTimeout(300);
  return page.evaluate((ready) => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? -1;
    const size = (r: PerformanceResourceTiming) => r.encodedBodySize || r.transferSize;
    return {
      ttfb: nav.responseStart, fcp, lcp: (window as unknown as { __lcp: number }).__lcp, dcl: nav.domContentLoadedEventEnd, ready,
      jsKB: res.filter((r) => r.initiatorType === "script" || r.name.endsWith(".js")).reduce((s, r) => s + size(r), 0) / 1024,
      totalKB: (res.reduce((s, r) => s + size(r), 0) + nav.encodedBodySize) / 1024,
      requests: res.length + 1, api: res.filter((r) => r.name.includes("/api/")).length,
    };
  }, ready);
}

async function softNav(page: Page, path: string): Promise<number> {
  const start = await page.evaluate((path) => {
    const link = [...document.querySelectorAll<HTMLAnchorElement>(".desktop-sidebar a[href]")].find((a) => new URL(a.href).pathname === path);
    if (!link) return -1;
    const t = performance.now(); link.click(); return t;
  }, path);
  if (start < 0) return -1;
  await page.waitForURL((url) => url.pathname === path, { timeout: 60_000 });
  const end = await (await page.waitForFunction(readyCheck, undefined, { polling: "raf", timeout: 60_000 })).jsonValue() as number;
  return end - start;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : NaN; };

test("逐頁載入時間", async ({ browser }) => {
  const results: Record<string, unknown> = {};
  for (const rate of RATES) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies(cookies);
    await context.addInitScript(installObservers);
    const table: Record<string, Record<string, number>> = {};
    for (const { name, path } of pages) {
      const samples: Load[] = [];
      for (let round = 0; round <= ROUNDS; round++) {
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        const load = await hardLoad(page, path);
        if (round > 0) samples.push(load);
        await page.close();
      }
      const pick = (k: keyof Load) => Math.round(median(samples.map((s) => s[k])) * 10) / 10;
      table[name] = { TTFB: pick("ttfb"), FCP: pick("fcp"), LCP: pick("lcp"), 就緒: pick("ready"), 最慢就緒: Math.round(Math.max(...samples.map((s) => s.ready))), JS_KB: pick("jsKB"), 請求: pick("requests"), API: pick("api") };
      results[`${rate}x:${path}`] = samples;
    }
    // 站內切換：從總覽依序點側邊欄。
    const soft: Record<string, number[]> = {};
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await hardLoad(page, "/overview");
    const targets = ["/records", "/scheduled", "/analysis", "/reconcile", "/settings", "/overview"];
    for (let round = 0; round <= ROUNDS; round++) for (const path of targets) { const ms = await softNav(page, path); if (round > 0 && ms >= 0) (soft[path] ??= []).push(ms); }
    await page.close();
    await context.close();
    console.log(`\n=== 整頁載入（CPU ${rate}x，${SERVER}，中位數 ms）===`);
    console.table(table);
    console.log(`=== 站內切換（CPU ${rate}x，點擊到就緒，中位數／最大 ms）===`);
    console.table(Object.fromEntries(Object.entries(soft).map(([p, xs]) => [p, { 中位數: Math.round(median(xs)), 最大: Math.round(Math.max(...xs)) }])));
    results[`${rate}x:table`] = table;
    results[`${rate}x:soft`] = soft;
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/results.json`, JSON.stringify({ server: SERVER, at: new Date().toISOString(), machine: { cpu: cpus()[0]?.model, cores: cpus().length, os: `${platform()} ${release()}` }, results }, null, 2));
});
