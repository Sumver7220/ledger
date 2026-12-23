// N01 階段 4 收尾 S4-C2（specs/changes/2026-11-15-monthly-spending.md）：約 1 MiB 單月去向回應的瀏覽器端量測。
// 與功能驗證分開：本 runner 關閉 trace／截圖／錄影、單一 worker；計時全在瀏覽器內（performance.now、MutationObserver、rAF），
// 不在計時中用角色 locator 掃描整棵樹。互動以程式點擊同一個 React handler，不是實際觸控，不等於 INP 或 iPhone Safari。
// 每一輪：初次呈現 → 依據切到項目 → 排序增加最多 → 展開全部 → 保持展開下鑽 → 返回仍全部展開 → 收合 → 直接開 all=1 → 重新整理。
// 任一導覽或畫面在時限內沒完成：先存網址、近期網路、主控台與頁面錯誤、DOM 統計與截圖，再讓測試失敗（不吞掉、不重試挑樣本）。
// 資料：與第 18.3 節 L-disjoint 相同分布（每月 1,500 筆、名稱各月不重疊、每月 80 筆退款），2026-09 與 2026-10 兩個月；量 2026-10。
// PERF_SERVER=production 時伺服器為真實時鐘；組數以本輪 API 實際回應為準，不硬寫。
import { test, expect, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";

type Spending = Schemas["MonthlySpending"];
const SERVER = process.env.PERF_SERVER === "production" ? "production" : "dev";
const OUT = `test-results/performance/n01-s4-${SERVER}${process.env.PERF_DISCLOSURE ? `-${process.env.PERF_DISCLOSURE}` : ""}`;
/** 量已結束的月份：dev（測試時鐘 2026-11-25）與 production（真實時鐘）都以整月對上月比較，資料形狀相同。 */
const MONTH = "2026-10";
const BASE = `month=${MONTH}&by=title&sort=increase`;
/** 每種速率的正式輪數（另有一輪暖身不計）；樣本少，報告只列原始值、中位數與最大值，不宣稱 p95。 */
const ROUNDS = { 1: Number(process.env.PERF_ROUNDS_DESKTOP ?? 5), 4: Number(process.env.PERF_ROUNDS_CPU4X ?? 3) } as const;
const RATES = (process.env.PERF_RATES ?? "1,4").split(",").map(Number) as (1 | 4)[];
const STEP_TIMEOUT = { 1: 60_000, 4: 120_000 } as const;

let cookies: Awaited<ReturnType<import("@playwright/test").APIRequestContext["storageState"]>>["cookies"];

test.beforeAll(async ({ request }) => {
  test.setTimeout(300_000);
  const email = `n01-perf-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "花費去向效能");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: owner.id } })).id;
  const sourceId = settings.defaults.paymentSource!.paymentSourceId;
  const categoryIds: string[] = [];
  for (let top = 0; top < 8; top++) {
    const parent = await prisma.category.create({ data: { ledgerId, kind: "expense", name: `大量大類 ${top}` } });
    categoryIds.push(parent.id);
    if (top < 4) for (let child = 0; child < 2; child++) categoryIds.push((await prisma.category.create({ data: { ledgerId, kind: "expense", name: `大量子類 ${top}-${child}`, parentId: parent.id } })).id);
  }
  for (const month of ["2026-09", MONTH]) {
    const rows = Array.from({ length: 1500 }, (_, index) => ({
      ledgerId, kind: "expense" as const, amount: 50 + ((index * 37) % 950),
      title: `${month} ${index % 1200 % 5 === 0 ? "Item" : "品項"} ${index % 1200}`,
      merchant: index < 1350 ? `商店 ${month} ${index % 500}` : null,
      categoryId: categoryIds[index % categoryIds.length]!, paymentSourceId: sourceId, paymentMethod: "cash" as const, createdVia: "web" as const,
      transactionDate: new Date(`${month}-${String(1 + (index % 30)).padStart(2, "0")}T00:00:00Z`),
    }));
    for (let offset = 0; offset < rows.length; offset += 500) await prisma.transaction.createMany({ data: rows.slice(offset, offset + 500) });
    const targets = await prisma.transaction.findMany({ where: { ledgerId, title: { startsWith: month } }, select: { id: true }, orderBy: { id: "asc" }, take: 80 });
    await prisma.refund.createMany({ data: targets.map((target, index) => ({ ledgerId, transactionId: target.id, amount: 10, selfAmount: index % 7 === 3 ? 0 : 10, createdVia: "web" as const, refundDate: new Date(`${month}-25T00:00:00Z`) })) });
  }
  cookies = (await request.storageState()).cookies;
});
test.afterAll(async () => { await prisma.$disconnect(); });

// ── 瀏覽器內的判斷與計時 ────────────────────────────────────────────────

type Probe = "list8" | "listAll" | "byTitle" | "sortIncrease" | "records" | "analysisAll" | "collapsed";
type PageApi = { rows(): number; ready(probe: Probe): boolean; marks: { list?: number; full?: number } };
declare global { interface Window { __perf: PageApi } }

/** 只看沒有被 Activity 隱藏的元素（Activity 以 display:none 保留離開的頁面）；不呼叫 getClientRects，避免在計時中強制排版。 */
function installProbes(expected: number) {
  const shown = (element: Element) => !element.closest("[style*='display: none']") && !element.closest("[hidden]");
  const list = () => [...document.querySelectorAll(".analysis-rows")].find(shown) ?? null;
  const params = () => new URLSearchParams(location.search);
  const api: PageApi = {
    marks: {},
    rows: () => list()?.children.length ?? -1,
    ready(probe) {
      const rows = api.rows();
      switch (probe) {
        case "list8": return rows === 8;
        case "listAll": return rows === expected;
        case "byTitle": return params().get("by") === "title" && rows === 8;
        case "sortIncrease": return params().get("sort") === "increase" && rows === 8;
        case "collapsed": return !params().has("all") && rows === 8;
        case "analysisAll": return location.pathname === "/analysis" && params().get("all") === "1" && rows === expected;
        case "records": return location.pathname === "/records"
          && [...document.querySelectorAll(".records-back-link")].some(shown)
          && ![...document.querySelectorAll("[role='status'][aria-label='正在載入紀錄']")].some(shown)
          && [...document.querySelectorAll("section[aria-label='紀錄列表']")].some((section) => shown(section) && section.getAttribute("aria-busy") !== "true");
      }
    },
  };
  window.__perf = api;
  // 載入後的初次呈現／全部列呈現時間（相對於導覽開始）；給「初次呈現」「直接開 all=1」「重新整理」用。
  const observer = new MutationObserver(() => {
    const rows = api.rows();
    if (rows >= 0 && api.marks.list === undefined) api.marks.list = performance.now();
    if (rows === expected && api.marks.full === undefined) { api.marks.full = performance.now(); observer.disconnect(); }
  });
  observer.observe(document, { childList: true, subtree: true });
}

/** 在瀏覽器內點擊並等到條件成立，再等一個 rAF＋task（畫面已提交）才停錶；逾時回傳 null。 */
async function timedClick(page: Page, selector: string, text: string | null, probe: Probe, timeout: number) {
  return page.evaluate(async ({ selector, text, probe, timeout }) => {
    const shown = (element: Element) => !element.closest("[style*='display: none']") && !element.closest("[hidden]");
    const target = [...document.querySelectorAll<HTMLElement>(selector)].find((element) => shown(element) && (text === null || element.textContent?.trim() === text));
    if (!target) throw new Error(`找不到可點擊的 ${selector}${text ? `「${text}」` : ""}`);
    const started = performance.now();
    target.click();
    return await new Promise<number | null>((resolve) => {
      const tick = () => {
        if (window.__perf.ready(probe)) { requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - started), 0)); return; }
        if (performance.now() - started > timeout) { resolve(null); return; }
        requestAnimationFrame(tick);
      };
      tick();
    });
  }, { selector, text, probe, timeout });
}

// ── 失敗診斷：不靠 trace ────────────────────────────────────────────────

type NetworkEntry = { at: number; kind: "request" | "response" | "failed"; method: string; url: string; resourceType: string; status?: number; rsc?: boolean; error?: string };
function recorder(page: Page) {
  const network: NetworkEntry[] = [];
  const consoleMessages: { at: number; type: string; text: string }[] = [];
  const pageErrors: { at: number; message: string }[] = [];
  const keep = <T,>(list: T[], item: T) => { list.push(item); if (list.length > 300) list.shift(); };
  const interesting = (url: string) => !/\/_next\/static\/|\.woff2?$|\/__nextjs_/.test(url);
  page.on("request", (item) => { if (interesting(item.url())) keep(network, { at: Date.now(), kind: "request", method: item.method(), url: item.url(), resourceType: item.resourceType(), rsc: item.headers()["rsc"] === "1" }); });
  page.on("response", (item) => { if (interesting(item.url())) keep(network, { at: Date.now(), kind: "response", method: item.request().method(), url: item.url(), resourceType: item.request().resourceType(), status: item.status(), rsc: item.request().headers()["rsc"] === "1" }); });
  page.on("requestfailed", (item) => keep(network, { at: Date.now(), kind: "failed", method: item.method(), url: item.url(), resourceType: item.resourceType(), error: item.failure()?.errorText }));
  page.on("console", (item) => { if (item.type() === "error" || item.type() === "warning") keep(consoleMessages, { at: Date.now(), type: item.type(), text: item.text().slice(0, 2000) }); });
  page.on("pageerror", (error) => keep(pageErrors, { at: Date.now(), message: `${error.name}: ${error.message}`.slice(0, 2000) }));
  return {
    async fail(where: string, startedAt: number): Promise<never> {
      const name = where.replace(/[^\w-]+/g, "_");
      await page.screenshot({ path: `${OUT}/stuck-${name}.png` }).catch(() => {});
      const dom = await page.evaluate(() => ({
        url: location.href, title: document.title, rows: window.__perf?.rows(), elements: document.getElementsByTagName("*").length,
        visibleMain: [...document.querySelectorAll("main")].map((main) => ({ hidden: !!main.closest("[style*='display: none']"), text: main.textContent?.slice(0, 300) })),
      })).catch((error: Error) => ({ evaluateError: error.message }));
      const since = (at: number) => at >= startedAt - 2_000;
      writeFileSync(`${OUT}/stuck-${name}.json`, JSON.stringify({ where, startedAt, failedAt: Date.now(), pageUrl: page.url(), dom, network: network.filter((item) => since(item.at)), console: consoleMessages.filter((item) => since(item.at)), pageErrors }, null, 2));
      throw new Error(`${where}：時限內沒有完成；診斷已存 ${OUT}/stuck-${name}.json`);
    },
    errorsSince: (at: number) => ({ console: consoleMessages.filter((item) => item.at >= at && item.type === "error").length, pageErrors: pageErrors.filter((item) => item.at >= at).length }),
  };
}

const summarize = (samples: number[]) => {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const median = sorted.length % 2 ? sorted[Math.floor(mid)]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const round = (value: number) => Math.round(value * 10) / 10;
  return { n: sorted.length, median: round(median), min: round(sorted[0]!), max: round(sorted.at(-1)!), raw: samples.map(round) };
};

test("約 1 MiB：初次呈現、切換、展開全部、保持展開下鑽／返回、直接開 all=1 與重新整理", async ({ page, context }) => {
  mkdirSync(OUT, { recursive: true });
  await context.addCookies(cookies);
  const body = await (await page.request.get(`/api/v1/analysis/month?month=${MONTH}`)).json() as Spending;
  const expected = body.groups.title!.length;
  expect(expected, "項目分組應有兩千多組").toBeGreaterThan(2_000);
  await page.addInitScript(installProbes, expected);
  const diagnose = recorder(page);
  const cdp = await context.newCDPSession(page);
  const report: Record<string, unknown> = {};
  const groups = { category: body.groups.category!.length, merchant: body.groups.merchant!.length, title: expected };

  // 開頁（goto／reload）後等某個 mark 出現；回傳相對導覽開始與相對 API responseEnd 的時間。
  const waitLoaded = async (where: string, probe: "list" | "full", timeout: number, startedAt: number) => {
    const ok = await page.waitForFunction((key) => window.__perf?.marks[key] !== undefined, probe, { timeout, polling: 100 }).then(() => true, () => false);
    if (!ok) await diagnose.fail(where, startedAt);
    return page.evaluate((key) => {
      const entry = performance.getEntriesByType("resource").filter((item) => item.name.includes("/api/v1/analysis/month")).at(-1) as PerformanceResourceTiming | undefined;
      const mark = window.__perf.marks[key]!;
      return { fromNavigationStart: mark, afterResponse: entry ? mark - entry.responseEnd : null, responseEnd: entry?.responseEnd ?? null };
    }, probe);
  };
  const click = async (where: string, selector: string, text: string | null, probe: Probe, rate: 1 | 4) => {
    const startedAt = Date.now();
    const ms = await timedClick(page, selector, text, probe, STEP_TIMEOUT[rate]).catch(async (error: Error) => { if (/Execution context was destroyed|navigation/i.test(error.message)) return null; throw error; });
    if (ms === null) await diagnose.fail(where, startedAt);
    return ms!;
  };

  for (const rate of RATES) {
    const label = rate === 1 ? "desktop" : "cpu4x";
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    // 解析：同一頁內取回字串後另量 JSON.parse；傳輸與解析分開。前 5 次暖身不計。
    await page.goto(`/analysis?${BASE}`);
    await waitLoaded(`${label} 解析前開頁`, "list", STEP_TIMEOUT[rate], Date.now());
    const parse = await page.evaluate(async (month) => {
      const samples: { fetchMs: number; parseMs: number; bytes: number }[] = [];
      for (let index = 0; index < 25; index++) {
        const started = performance.now();
        const text = await (await fetch(`/api/v1/analysis/month?month=${month}`, { cache: "no-store" })).text();
        const fetched = performance.now();
        JSON.parse(text);
        samples.push({ fetchMs: fetched - started, parseMs: performance.now() - fetched, bytes: new TextEncoder().encode(text).length });
      }
      return samples.slice(5);
    }, MONTH);

    const samples: Record<string, number[]> = { firstRenderAfterResponse: [], firstRenderFromNavigation: [], switchByToTitle: [], sortIncrease: [], expandAll: [], drillWhileExpanded: [], returnExpanded: [], collapse: [], directAllFromNavigation: [], directAllAfterResponse: [], reloadAllFromNavigation: [], reloadAllAfterResponse: [] };
    const dom: Record<string, number>[] = [];
    const errorsAt = Date.now();
    for (let round = 0; round <= ROUNDS[rate]; round++) {
      const where = (step: string) => `${label} 第 ${round} 輪 ${step}`;
      const record = (key: string, value: number | null) => { if (round > 0 && value !== null) samples[key]!.push(value); };
      // 1. 初次呈現（預設依分類、8 列）。
      let startedAt = Date.now();
      await page.goto(`/analysis?month=${MONTH}`);
      const first = await waitLoaded(where("初次呈現"), "list", STEP_TIMEOUT[rate], startedAt);
      record("firstRenderAfterResponse", first.afterResponse); record("firstRenderFromNavigation", first.fromNavigationStart);
      const settled = await page.waitForFunction(() => window.__perf.ready("list8"), undefined, { timeout: STEP_TIMEOUT[rate] }).then(() => true, () => false);
      if (!settled) await diagnose.fail(where("初次呈現 8 列"), startedAt);
      // 2.–4. 切換依據、排序、展開全部。
      record("switchByToTitle", await click(where("依據切到項目"), "[role='radiogroup'][aria-label='彙總依據'] label", "項目", "byTitle", rate));
      // A02：排序是選單；先打開（不計時），計時從點「增加最多」開始。
      await page.locator("button[aria-label^='排序：']").click();
      record("sortIncrease", await click(where("排序增加最多"), "[role='menuitemradio']", "增加最多", "sortIncrease", rate));
      record("expandAll", await click(where("展開全部"), ".analysis-expand", null, "listAll", rate));
      if (round === 1) dom.push(await page.evaluate(() => ({ elements: document.getElementsByTagName("*").length, links: document.querySelectorAll(".analysis-rows a").length, details: document.querySelectorAll(".analysis-rows .analysis-row-toggle").length, rows: window.__perf.rows() })));
      // 5.–6. 保持展開下鑽第一列，再以返回連結回到全部展開。
      record("drillWhileExpanded", await click(where("展開中下鑽"), ".analysis-rows > li .analysis-row-main", null, "records", rate));
      record("returnExpanded", await click(where("返回仍全部展開"), ".records-back-link", null, "analysisAll", rate));
      expect(new URLSearchParams(new URL(page.url()).search).toString(), `${where("返回")} 網址`).toBe(`${BASE}&all=1`);
      // 7. 收合。
      record("collapse", await click(where("收合"), ".analysis-expand", null, "collapsed", rate));
      // 8. 直接開 all=1；9. 重新整理。
      startedAt = Date.now();
      await page.goto(`/analysis?${BASE}&all=1`);
      const direct = await waitLoaded(where("直接開 all=1"), "full", STEP_TIMEOUT[rate], startedAt);
      record("directAllFromNavigation", direct.fromNavigationStart); record("directAllAfterResponse", direct.afterResponse);
      startedAt = Date.now();
      await page.reload();
      const reloaded = await waitLoaded(where("重新整理 all=1"), "full", STEP_TIMEOUT[rate], startedAt);
      record("reloadAllFromNavigation", reloaded.fromNavigationStart); record("reloadAllAfterResponse", reloaded.afterResponse);
    }
    report[label] = {
      cpuThrottlingRate: rate, rounds: ROUNDS[rate],
      response: { bytes: parse[0]!.bytes, kib: Math.round(parse[0]!.bytes / 102.4) / 10, groups },
      dom: dom[0] ?? null,
      fetchMs: summarize(parse.map((item) => item.fetchMs)), parseMs: summarize(parse.map((item) => item.parseMs)),
      ...Object.fromEntries(Object.entries(samples).map(([key, values]) => [`${key}Ms`, summarize(values)])),
      errorsDuringRounds: diagnose.errorsSince(errorsAt),
    };
    writeFileSync(`${OUT}/large-response.json`, JSON.stringify({ server: SERVER, report }, null, 2));
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  writeFileSync(`${OUT}/large-response.json`, JSON.stringify({
    server: SERVER,
    note: "trace／截圖／錄影關閉；瀏覽器內計時；程式點擊同一個 React handler；cpu4x 為 CDP 降速參考，不等於 iPhone Safari 或 INP。每種速率另有一輪暖身不計。樣本少，只列原始值、中位數與最大值。",
    environment: { node: process.version, platform: `${platform()} ${release()}`, cpu: cpus()[0]?.model, cores: cpus().length, memoryGb: Math.round(totalmem() / 1024 ** 3), browser: page.context().browser()?.version() },
    report,
  }, null, 2));
  const first = Object.values(report)[0] as { response: { bytes: number } } | undefined;
  expect(first?.response.bytes ?? 0, "量測資料應約 1 MiB").toBeGreaterThan(900 * 1024);
});

// 第 21 節 lazy 實驗卡住時的原順序：展開全部 → 收合 → 下鑽第一列 → 返回。每種速率 3 輪，任一輪卡住即保存診斷並失敗。
test("原卡住順序：展開全部後收合再下鑽與返回", async ({ page, context }) => {
  mkdirSync(OUT, { recursive: true });
  await context.addCookies(cookies);
  const expected = ((await (await page.request.get(`/api/v1/analysis/month?month=${MONTH}`)).json()) as Spending).groups.title!.length;
  await page.addInitScript(installProbes, expected);
  const diagnose = recorder(page);
  const cdp = await context.newCDPSession(page);
  const results: { rate: number; round: number; expandMs: number; collapseMs: number; drillMs: number; returnMs: number }[] = [];
  for (const rate of RATES) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    const label = rate === 1 ? "desktop" : "cpu4x";
    for (let round = 1; round <= 3; round++) {
      const where = (step: string) => `原順序 ${label} 第 ${round} 輪 ${step}`;
      const step = async (name: string, selector: string, text: string | null, probe: Probe) => {
        const startedAt = Date.now();
        const ms = await timedClick(page, selector, text, probe, STEP_TIMEOUT[rate]).catch((error: Error) => { if (/Execution context was destroyed|navigation/i.test(error.message)) return null; throw error; });
        if (ms === null) await diagnose.fail(where(name), startedAt);
        return ms!;
      };
      await page.goto(`/analysis?${BASE}`);
      const ok = await page.waitForFunction(() => window.__perf?.ready("list8"), undefined, { timeout: STEP_TIMEOUT[rate] }).then(() => true, () => false);
      if (!ok) await diagnose.fail(where("開頁"), Date.now() - STEP_TIMEOUT[rate]);
      const expandMs = await step("展開全部", ".analysis-expand", null, "listAll");
      const collapseMs = await step("收合", ".analysis-expand", null, "collapsed");
      const drillMs = await step("下鑽", ".analysis-rows > li .analysis-row-main", null, "records");
      const returnMs = await step("返回", ".records-back-link", null, "sortIncrease");
      results.push({ rate, round, expandMs, collapseMs, drillMs, returnMs });
      writeFileSync(`${OUT}/collapse-then-drill.json`, JSON.stringify({ server: SERVER, disclosure: process.env.PERF_DISCLOSURE ?? "eager", results }, null, 2));
    }
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
});
