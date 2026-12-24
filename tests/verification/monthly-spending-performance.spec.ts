// N01 階段 3：單月聚合 GET /analysis/month 的 S／M／L 量測（specs/changes/2026-11-15-monthly-spending.md）。
// 每種規模一個獨立帳本，各有 2025-12 至 2026-11 共 12 個月資料；所選月份為測試時鐘的本月（2026-11）。
// S／M／L 各月共用同一組名稱；L-disjoint（第 18.2 節 C2）的商家／項目名稱帶交易月份，各月不重疊，
// 量的是「整月 ∪ 上期比較期間」聯集最大的情況，並斷言確有只在上期出現的組。
// 報告保留每個案例全部 20 次正式樣本（伺服器、客戶端）與回應 raw／gzip bytes，可重算 p50／p95。
// 每個案例：首次 HTTP 請求另列（該 route 在本程序的第一次請求含 Next dev 編譯，已在欄位名稱註明）；
// 伺服器處理時間在本程序直接呼叫服務函式（同一隔離資料庫）：首次直接呼叫另列、暖身 5 次不計、正式 20 次循序；
// 客戶端總延遲經 HTTP：暖身 5 次不計、正式 20 次。p95 取排序後第 19 筆，p50 取第 10、11 筆平均。兩種時間不混用。
import { test, expect, request as playwrightRequest, type APIRequestContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { gzipSync } from "node:zlib";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import { getMonthlySpending } from "../../src/features/reports/server/monthly-spending";
import { getOverview } from "../../src/features/reports/server/overview";
import { addMonths } from "../../src/shared/domain/month";
import { daysInMonth, spendingPeriods } from "../../src/features/reports/domain/spending-periods";
import { SPENDING_MODES, type SpendingMode } from "../../src/features/reports/domain/monthly-spending";
import type { Schemas } from "../../src/contracts";

type Spending = Schemas["MonthlySpending"];
const SCALES = [
  { name: "S", perMonth: 60, titles: 50, merchants: 30, refunds: 2 },
  { name: "M", perMonth: 300, titles: 250, merchants: 120, refunds: 15 },
  { name: "L", perMonth: 1_500, titles: 1_200, merchants: 500, refunds: 80 },
  { name: "L-disjoint", perMonth: 1_500, titles: 1_200, merchants: 500, refunds: 80, disjoint: true },
] as const;
type Scale = (typeof SCALES)[number];
const isDisjoint = (scale: Scale) => "disjoint" in scale && scale.disjoint;
const MONTHS = Array.from({ length: 12 }, (_, index) => addMonths("2025-12", index));
const SELECTED = "2026-11";
// 門檻（第 4 節，本機暖機後伺服器處理時間）：超過即停止回報，不在此放寬。
// L-disjoint 是 L 規模的資料分布變體，套用 L 的門檻。
const THRESHOLDS = { M: { serverP95Ms: 300 }, L: { serverP95Ms: 800, gzipKb: 80 }, "L-disjoint": { serverP95Ms: 800, gzipKb: 80 } } as const;
const nbsp = String.fromCharCode(0xa0);
const ideographicSpace = String.fromCharCode(0x3000);

const percentile = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return { p50: Math.round(((sorted[9]! + sorted[10]!) / 2) * 10) / 10, p95: Math.round(sorted[18]! * 10) / 10, max: Math.round(sorted.at(-1)! * 10) / 10 };
};
const round = (value: number) => Math.round(value * 10) / 10;

// 名稱帶前後空白與大小寫變化，確認量測走的是實際正規化路徑。
function spelled(base: string, index: number) {
  switch (index % 4) {
    case 1: return ` ${base}`;
    case 2: return `${base}${ideographicSpace}`;
    case 3: return `\t${base}${nbsp}`;
    default: return base;
  }
}

async function seedLedger(scale: Scale) {
  // 帳號系統會把信箱轉成小寫，這裡直接用小寫以便以信箱查回使用者。
  const email = `monthly-spending-${scale.name.toLowerCase()}-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, `花費去向量測 ${scale.name}`);
  const api = await playwrightRequest.newContext({ baseURL: test.info().project.use.baseURL });
  const login = await api.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(login.ok()).toBe(true);
  const settings = await (await api.get("/api/v1/settings")).json() as Schemas["Settings"];
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  const paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  // 8 個大類，其中 4 個各有 2 個子類：共 16 個可記帳分類。
  const categoryIds: string[] = [];
  for (let top = 0; top < 8; top++) {
    const parent = await prisma.category.create({ data: { ledgerId, kind: "expense", name: `量測大類 ${scale.name}${top}` } });
    categoryIds.push(parent.id);
    if (top < 4) for (let child = 0; child < 2; child++) categoryIds.push((await prisma.category.create({ data: { ledgerId, kind: "expense", name: `量測子類 ${scale.name}${top}-${child}`, parentId: parent.id } })).id);
  }
  const named = Math.floor(scale.perMonth * 0.9);
  for (const month of MONTHS) {
    const days = daysInMonth(month);
    const rows = Array.from({ length: scale.perMonth }, (_, index) => {
      const titleIndex = index % scale.titles;
      const base = titleIndex % 5 === 0 ? `Item ${titleIndex}` : `品項 ${titleIndex}`;
      const title = isDisjoint(scale) ? `${month} ${base}` : base;
      const merchant = isDisjoint(scale) ? `商店 ${month} ${index % scale.merchants}` : `商店 ${index % scale.merchants}`;
      return {
        ledgerId, kind: "expense" as const, amount: 50 + ((index * 37) % 950),
        title: spelled(index % 2 === 0 ? title : title.toUpperCase(), index),
        // 前 90% 有商家（輪流涵蓋全部商家名），後 10% 未填。
        merchant: index < named ? spelled(merchant, index >> 1) : null,
        categoryId: categoryIds[index % categoryIds.length]!, paymentSourceId, paymentMethod: "cash" as const, createdVia: "web" as const,
        transactionDate: new Date(`${month}-${String(1 + (index % days)).padStart(2, "0")}T00:00:00Z`),
      };
    });
    for (let offset = 0; offset < rows.length; offset += 1000) await prisma.transaction.createMany({ data: rows.slice(offset, offset + 1000) });
  }
  // 每月退款：一半退上個月的消費（跨月），一半退同月；退款日為該月 25 日，每 7 筆有 1 筆 selfAmount＝0。
  for (const [position, month] of MONTHS.entries()) {
    const sameMonth = await prisma.transaction.findMany({ where: { ledgerId, transactionDate: { gte: new Date(`${month}-01T00:00:00Z`), lt: new Date(`${addMonths(month, 1)}-01T00:00:00Z`) } }, select: { id: true, transactionDate: true }, orderBy: { id: "asc" }, take: scale.refunds });
    const previous = position === 0 ? [] : await prisma.transaction.findMany({ where: { ledgerId, transactionDate: { gte: new Date(`${addMonths(month, -1)}-01T00:00:00Z`), lt: new Date(`${month}-01T00:00:00Z`) } }, select: { id: true }, orderBy: { id: "desc" }, take: scale.refunds });
    const targets = Array.from({ length: scale.refunds }, (_, index) => (index % 2 === 1 && previous[index] ? previous[index]! : sameMonth[index]!));
    await prisma.refund.createMany({ data: targets.map((target, index) => ({
      ledgerId, transactionId: target.id, amount: 10, selfAmount: index % 7 === 3 ? 0 : 10, createdVia: "web" as const,
      refundDate: new Date(`${month}-25T00:00:00Z`),
    })) });
  }
  return { api, ledgerId };
}

async function measure(api: APIRequestContext, path: string, direct: () => Promise<unknown>) {
  let start = performance.now();
  const first = await api.get(path);
  const firstHttpMs = performance.now() - start;
  expect(first.status(), path).toBe(200);
  start = performance.now();
  await direct();
  const firstDirectMs = performance.now() - start;
  for (let index = 0; index < 5; index++) await direct();
  const server: number[] = [];
  for (let index = 0; index < 20; index++) {
    start = performance.now();
    await direct();
    server.push(performance.now() - start);
  }
  const client: number[] = [];
  let raw = 0;
  let gzip = 0;
  for (let index = 0; index < 25; index++) {
    start = performance.now();
    const response = await api.get(path);
    const body = await response.body();
    const elapsed = performance.now() - start;
    expect(response.status(), path).toBe(200);
    if (index >= 5) client.push(elapsed);
    raw = body.length;
    gzip = gzipSync(body).length;
  }
  return {
    firstHttpMs: round(firstHttpMs), firstDirectCallMs: round(firstDirectMs), serverMs: percentile(server), clientMs: percentile(client),
    // 全部正式樣本（未取整、依執行順序），供重算統計。
    serverSamplesMs: server, clientSamplesMs: client,
    responseBytes: { raw, gzip }, jsonKb: { raw: round(raw / 1024), gzip: round(gzip / 1024) },
  };
}

test("monthly spending aggregation S/M/L: correctness and measured server time", async () => {
  test.setTimeout(600_000);
  const results = [];
  let routeCompiledBy: string | null = null;
  for (const scale of SCALES) {
    const { api, ledgerId } = await seedLedger(scale);
    const fullBody = await (await api.get(`/api/v1/analysis/month?month=${SELECTED}`)).json() as Spending;
    routeCompiledBy ??= `${scale.name} 的第一次請求（不列入任何樣本）`;
    const asOf = fullBody.asOf;
    const periods = spendingPeriods(SELECTED, asOf);
    // 正確性：整月淨額＝總覽同月支出；三種模式列加總＝整月；資料庫筆數一致。
    const overview = await (await api.get(`/api/v1/overview?month=${SELECTED}`)).json() as Schemas["Overview"];
    expect(fullBody.totals.expense, scale.name).toBe(overview.totals.expense);
    expect(fullBody.totals.expenseCount, scale.name).toBe(scale.perMonth);
    expect(fullBody.totals.refundCount, scale.name).toBe(scale.refunds);
    for (const mode of SPENDING_MODES) {
      const groups = fullBody.groups[mode]!;
      expect(groups.reduce((sum, group) => sum + group.month.expense, 0), `${scale.name} ${mode}`).toBe(fullBody.totals.expense);
    }
    if (isDisjoint(scale)) {
      expect(fullBody.groups.title!.filter((group) => group.previousOnly).length, `${scale.name} 應有只在上期出現的項目`).toBeGreaterThan(0);
      expect(fullBody.groups.title!.length, `${scale.name} 項目聯集應大於單月項目數 1.5 倍`).toBeGreaterThan(scale.titles * 1.5);
    }
    const direct = (modes: readonly SpendingMode[]) => () => getMonthlySpending(ledgerId, periods, modes);
    const full = await measure(api, `/api/v1/analysis/month?month=${SELECTED}`, direct(SPENDING_MODES));
    const categoryOnly = await measure(api, `/api/v1/analysis/month?month=${SELECTED}&groups=category`, direct(["category"]));
    const overviewTiming = await measure(api, `/api/v1/overview?month=${SELECTED}`, () => getOverview(ledgerId, SELECTED));
    results.push({
      scale: scale.name,
      dataset: { ...scale, disjointNames: isDisjoint(scale), months: MONTHS.length, ledgerTransactions: scale.perMonth * MONTHS.length, ledgerRefunds: scale.refunds * MONTHS.length },
      groups: {
        category: fullBody.groups.category!.length, merchant: fullBody.groups.merchant!.length, title: fullBody.groups.title!.length,
        previousOnlyMerchants: fullBody.groups.merchant!.filter((group) => group.previousOnly).length,
        previousOnlyTitles: fullBody.groups.title!.filter((group) => group.previousOnly).length,
      },
      cases: { full, categoryOnly, overview: overviewTiming },
    });
    await api.dispose();
  }
  const [{ version: postgres }] = await prisma.$queryRaw<Array<{ version: string }>>`SELECT version()`;
  const report = {
    measuredAt: new Date().toISOString(),
    environment: { node: process.version, postgres, os: `${platform()} ${release()}`, cpu: cpus()[0]?.model, cpuCount: cpus().length, memoryGb: Math.round(totalmem() / 1024 ** 3), server: "Next dev（verification 隔離資料庫，workers 1）" },
    selectedMonth: SELECTED,
    method: "firstHttpMs＝該案例第一次 HTTP 請求；route 的 Next dev 首次編譯由每種規模的正確性請求先吸收（見 routeCompiledBy），不在任何樣本內。firstDirectCallMs＝本程序首次直接呼叫，非冷資料庫。暖身 5 次不計；正式 20 次循序；p50 取第 10、11 筆平均，p95 取排序後第 19 筆",
    routeCompiledBy,
    thresholds: THRESHOLDS,
    results,
  };
  mkdirSync("test-results/verification", { recursive: true });
  writeFileSync("test-results/verification/n01-monthly-spending-performance.json", JSON.stringify(report, null, 2));
  const byScale = Object.fromEntries(results.map((result) => [result.scale, result.cases.full]));
  expect(byScale.M!.serverMs.p95, "M 伺服器 p95").toBeLessThanOrEqual(THRESHOLDS.M.serverP95Ms);
  expect(byScale.L!.serverMs.p95, "L 伺服器 p95").toBeLessThanOrEqual(THRESHOLDS.L.serverP95Ms);
  expect(byScale.L!.jsonKb.gzip, "L gzip KB").toBeLessThanOrEqual(THRESHOLDS.L.gzipKb);
  expect(byScale["L-disjoint"]!.serverMs.p95, "L-disjoint 伺服器 p95").toBeLessThanOrEqual(THRESHOLDS["L-disjoint"].serverP95Ms);
  expect(byScale["L-disjoint"]!.jsonKb.gzip, "L-disjoint gzip KB").toBeLessThanOrEqual(THRESHOLDS["L-disjoint"].gzipKb);
});

test.afterAll(async () => { await prisma.$disconnect(); });
