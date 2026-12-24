// N01 階段 2：紀錄精確篩選（商家／項目／未填商家／只含直接記在大類）的量測與畫面驗證。
// 量測依 specs/changes/2026-11-15-monthly-spending.md：累積 5,000 筆、單一商家 2,000 筆；冷啟動 1 次另列，暖身 5 次不計，正式 20 次循序。
// 伺服器處理時間在本程序直接呼叫 searchRecords（同一個隔離資料庫）；客戶端總延遲經 HTTP（Next dev）另列，兩者不混用。
import { expect, type APIRequestContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { gzipSync } from "node:zlib";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import { searchRecords } from "../../src/features/reports/server/records-search";
import type { Schemas } from "../../src/contracts";
import { test } from "./support/test";

type Records = Schemas["RecordsPage"];
const password = randomBytes(24).toString("base64url");
const email = `records-exact-${randomUUID()}@example.invalid`;
const TOTAL = 5000;
const MERCHANT = "全聯";
// 單一商家 2,000 筆，以四種寫法存入（前後空白不同），正規化後同一個商家。
const merchantSpellings = [MERCHANT, ` ${MERCHANT}`, `${MERCHANT}${String.fromCharCode(0x3000)}`, `${String.fromCharCode(0x09)}${MERCHANT}${String.fromCharCode(0xa0)}`];
const THRESHOLD_MS = 400;
let ledgerId: string;
let categoryId: string;
let childCategoryId: string;
let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
const expected = { merchantAll: 0, merchantRefundsAll: 0, noMerchantAll: 0, octMerchant: 0, octMerchantRefunds: 0 };

const dayOf = (index: number) => new Date(Date.UTC(2024, 0, 1 + (index % 1065)));
const kindOf = (index: number) => (index % 5 < 2 ? "merchant" : index % 10 === 2 ? "none" : "other");

test.beforeAll(async ({ request }) => {
  test.setTimeout(180_000);
  await createCredentialUser(email, password, "精確篩選量測");
  const login = await request.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(login.ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  categoryId = settings.defaults.category!.categoryId;
  childCategoryId = (await prisma.category.create({ data: { ledgerId, kind: "expense", name: "量測子類", parentId: categoryId } })).id;
  const paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  for (let offset = 0; offset < TOTAL; offset += 1000) {
    await prisma.transaction.createMany({ data: Array.from({ length: 1000 }, (_, position) => {
      const index = offset + position;
      const kind = kindOf(index);
      return {
        ledgerId, kind: "expense" as const, title: `項目 ${String(index % 1200).padStart(4, "0")}`, amount: 10 + (index % 7),
        merchant: kind === "merchant" ? merchantSpellings[index % merchantSpellings.length] : kind === "none" ? null : `商家 ${index % 500}`,
        categoryId: index % 3 === 0 ? childCategoryId : categoryId, paymentSourceId, paymentMethod: "cash" as const, createdVia: "web" as const, transactionDate: dayOf(index),
      };
    }) });
  }
  // 退款 80 筆：40 筆在 2026-10 的該商家消費上（退款日同月），40 筆在其他商家。
  const octMerchant = await prisma.$queryRaw<Array<{ id: string; amount: number }>>`SELECT transaction_id AS id, amount FROM transactions WHERE ledger_id = ${ledgerId}::uuid AND transaction_date BETWEEN '2026-10-01' AND '2026-10-31' AND lower(btrim(merchant, ${String.fromCharCode(0x20, 0x09, 0x0d, 0x0a, 0x3000, 0xa0)})) = ${MERCHANT} ORDER BY transaction_id LIMIT 40`;
  const others = await prisma.$queryRaw<Array<{ id: string }>>`SELECT transaction_id AS id FROM transactions WHERE ledger_id = ${ledgerId}::uuid AND merchant LIKE '商家 %' ORDER BY transaction_id LIMIT 40`;
  expect(octMerchant).toHaveLength(40);
  await prisma.refund.createMany({ data: [
    ...octMerchant.map((row) => ({ ledgerId, transactionId: row.id, amount: 1, selfAmount: 1, createdVia: "web" as const, refundDate: new Date("2026-10-31") })),
    ...others.map((row) => ({ ledgerId, transactionId: row.id, amount: 1, selfAmount: 1, createdVia: "web" as const, refundDate: new Date("2026-11-01") })),
  ] });
  for (let index = 0; index < TOTAL; index++) {
    if (kindOf(index) === "merchant") expected.merchantAll++;
    if (kindOf(index) === "none") expected.noMerchantAll++;
    if (kindOf(index) === "merchant" && dayOf(index).toISOString().startsWith("2026-10")) expected.octMerchant++;
  }
  expected.merchantRefundsAll = 40;
  expected.octMerchantRefunds = 40;
  state = await request.storageState();
});
test.beforeEach(async ({ context }) => { await context.addCookies(state.cookies); });
test.afterAll(async () => { await prisma.$disconnect(); });

const percentile = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return { p50: Math.round(((sorted[9]! + sorted[10]!) / 2) * 10) / 10, p95: Math.round(sorted[18]! * 10) / 10, max: Math.round(sorted.at(-1)! * 10) / 10 };
};

test("exact filters on a 5,000-record ledger: correctness and measured server time", async ({ page }) => {
  test.setTimeout(300_000);
  const cases = [
    { name: "商家（不限日期，2,000 筆）", query: `merchant=${encodeURIComponent(MERCHANT)}`, count: expected.merchantAll + expected.merchantRefundsAll, idPrequery: true },
    { name: "分析下鑽：2026-10 支出＋商家", query: `month=2026-10&recordType=expense&merchant=${encodeURIComponent(MERCHANT)}`, count: expected.octMerchant + expected.octMerchantRefunds, idPrequery: true },
    { name: "未填商家（不限日期）", query: "noMerchant=1", count: expected.noMerchantAll, idPrequery: true },
    { name: "項目（不限日期）", query: `title=${encodeURIComponent("項目 0007")}`, count: null, idPrequery: true },
    { name: "對照：無精確條件（不限日期）", query: "", count: TOTAL + 80, idPrequery: false },
    { name: "對照：分類只含直接記在大類", query: `categoryId=${"{category}"}&categoryScope=direct`, count: null, idPrequery: false },
  ];
  const results = [];
  for (const item of cases) {
    const query = item.query.replace("{category}", categoryId);
    const params = () => new URLSearchParams(query);
    // 正確性：完整讀完各頁，count／counts／totals 每頁一致且列數等於 count。
    const first = await page.request.get(`/api/v1/records?${query}`);
    expect(first.status(), item.name).toBe(200);
    const firstBody = await first.json() as Records;
    if (item.count !== null) expect(firstBody.count, item.name).toBe(item.count);
    expect(firstBody.count, item.name).toBe(firstBody.counts.expense + firstBody.counts.income + firstBody.counts.refund + firstBody.counts.debt);
    let seen = 0;
    let cursor = firstBody.nextCursor;
    seen += firstBody.items.length;
    while (cursor) {
      const next = await page.request.get(`/api/v1/records?${query ? `${query}&` : ""}cursor=${cursor}`);
      expect(next.status(), item.name).toBe(200);
      const body = await next.json() as Records;
      expect(body.totals, item.name).toEqual(firstBody.totals);
      seen += body.items.length;
      cursor = body.nextCursor;
    }
    expect(seen, `${item.name}：逐頁列數`).toBe(firstBody.count);

    // 伺服器處理時間（本程序呼叫 searchRecords）：冷 1、暖身 5、正式 20。
    const time = async () => { const start = performance.now(); const result = await searchRecords(ledgerId, params()); const elapsed = performance.now() - start; expect("error" in result).toBe(false); return elapsed; };
    const serverCold = await time();
    for (let index = 0; index < 5; index++) await time();
    const server: number[] = [];
    for (let index = 0; index < 20; index++) server.push(await time());

    // 客戶端總延遲（HTTP，含驗證、序列化與 Next dev 開銷）：暖身 5、正式 20。
    const client: number[] = [];
    let raw = 0;
    let gzip = 0;
    for (let index = 0; index < 25; index++) {
      const start = performance.now();
      const response = await page.request.get(`/api/v1/records?${query}`);
      const body = await response.body();
      const elapsed = performance.now() - start;
      if (index >= 5) client.push(elapsed);
      raw = body.length;
      gzip = gzipSync(body).length;
    }
    results.push({ case: item.name, query, count: firstBody.count, counts: firstBody.counts, idPrequery: item.idPrequery, serverColdMs: Math.round(serverCold * 10) / 10, serverMs: percentile(server), clientMs: percentile(client), responseBytes: { raw, gzip }, serverSamplesMs: server.map((value) => Math.round(value * 10) / 10) });
  }
  const [{ version: postgres }] = await prisma.$queryRaw<Array<{ version: string }>>`SELECT version()`;
  const report = {
    measuredAt: new Date().toISOString(),
    environment: { node: process.version, postgres, os: `${platform()} ${release()}`, cpu: cpus()[0]?.model, cpuCount: cpus().length, memoryGb: Math.round(totalmem() / 1024 ** 3), server: "Next dev（verification 隔離資料庫）；伺服器時間為本程序直接呼叫 searchRecords" },
    dataset: { transactions: TOTAL, singleMerchant: expected.merchantAll, merchantSpellings: merchantSpellings.length, noMerchant: expected.noMerchantAll, refunds: 80, months: "2024-01 至 2026-11" },
    method: "冷 1 次另列；暖身 5 次不計；正式 20 次循序；p50 取第 10、11 筆平均，p95 取排序後第 19 筆",
    thresholdMs: { serverP95: THRESHOLD_MS },
    results,
  };
  mkdirSync("test-results/verification", { recursive: true });
  writeFileSync("test-results/verification/n01-records-exact-performance.json", JSON.stringify(report, null, 2));
  // 門檻（第 4 節）：紀錄商家篩選暖機後伺服器處理時間 p95 > 400 ms 即停止回報，不在此放寬。
  for (const result of results.filter((row) => row.idPrequery)) expect(result.serverMs.p95, `${result.case} 伺服器 p95`).toBeLessThanOrEqual(THRESHOLD_MS);
});

test("records page shows exact-filter chips, removes them and splits counts only for expense lists with refunds", async ({ page }) => {
  const summary = page.locator(".records-summary:visible");
  const chips = page.getByTestId("record-filter-chip");
  const lastRecords = () => page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/records" && response.status() === 200);

  // 商家：支出＋有退款 → 補分項；分項等於 API 的 counts。
  let response = lastRecords();
  await page.goto(`/records?month=2026-10&recordType=expense&merchant=${encodeURIComponent(MERCHANT)}`);
  let body = await (await response).json() as Records;
  await expect(chips).toHaveText(["2026 年 10 月", "支出", `商家：${MERCHANT}`]);
  await expect(summary).toContainText(`${body.count} 筆（消費 ${body.counts.expense} 筆、退款 ${body.counts.refund} 筆）`);
  expect(body.counts).toEqual({ expense: expected.octMerchant, income: 0, refund: expected.octMerchantRefunds, debt: 0 });
  await page.screenshot({ path: "test-results/verification/n01-records-merchant-chip.png" });

  // 移除商家標籤：網址與請求都不再帶 merchant，筆數改為整月支出。
  response = lastRecords();
  await chips.filter({ hasText: `商家：${MERCHANT}` }).getByRole("button", { name: "移除商家條件" }).click();
  body = await (await response).json() as Records;
  await expect(chips).toHaveText(["2026 年 10 月", "支出"]);
  await expect.poll(() => new URL(page.url()).searchParams.has("merchant")).toBe(false);
  expect(body.counts.expense).toBeGreaterThan(expected.octMerchant);

  // 未填商家、不限類型 → 只顯示總筆數（P4 不套用到混合列表）。
  response = lastRecords();
  await page.goto("/records?month=2026-10&noMerchant=1");
  body = await (await response).json() as Records;
  await expect(chips).toHaveText(["2026 年 10 月", "未填商家"]);
  await expect(summary).toContainText(`${body.count} 筆`);
  await expect(summary).not.toContainText("消費");

  // 只含直接記在大類：標籤為「{大類}（未細分）」，結果不含子類別。
  const settings = await (await page.request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const parentName = settings.categories.find((category) => category.categoryId === categoryId)!.name;
  response = lastRecords();
  await page.goto(`/records?month=2026-10&recordType=expense&categoryId=${categoryId}&categoryScope=direct`);
  body = await (await response).json() as Records;
  await expect(chips).toHaveText(["2026 年 10 月", `${parentName}（未細分）`, "支出"]);
  const direct = await prisma.transaction.count({ where: { ledgerId, categoryId, transactionDate: { gte: new Date("2026-10-01"), lt: new Date("2026-11-01") } } });
  expect(body.counts.expense).toBe(direct);

  // 項目：條件值的前後空白由伺服器正規化。
  response = lastRecords();
  await page.goto(`/records?month=all&title=${encodeURIComponent(" 項目 0007 ")}`);
  body = await (await response).json() as Records;
  await expect(chips).toHaveText([/^項目：\s*項目 0007\s*$/]);
  expect(body.count).toBeGreaterThan(0);
});

// 階段 2 複查 P2：合法 120 字的連續英數名稱不能把移除鍵擠出手機畫面。
// 只量整頁寬度會被外層裁切掩蓋，所以逐一量標籤、文字與移除鍵的位置，並以命中測試確認移除鍵在原位可點。
test("long merchant and title chips stay inside the panel and their remove buttons stay reachable", async ({ page }) => {
  const names = { merchant: "SHOP" + "X".repeat(116), title: "ITEM" + "Y".repeat(116) };
  const settings = await (await page.request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const created = await page.request.post("/api/v1/transactions", { data: { kind: "expense", amount: 10, ...names, transactionDate: "2025-06-15", categoryId: settings.defaults.category!.categoryId } });
  expect(created.status()).toBe(201);
  const labels = { merchant: { text: `商家：${names.merchant}`, remove: "移除商家條件" }, title: { text: `項目：${names.title}`, remove: "移除項目條件" } } as const;
  const evidence: unknown[] = [];
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const key of ["merchant", "title"] as const) {
      expect(names[key]).toHaveLength(120);
      let response = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/records" && r.status() === 200);
      await page.goto(`/records?month=2025-06&recordType=expense&${key}=${encodeURIComponent(names[key])}`);
      expect(((await (await response).json()) as Records).count).toBe(1);
      const chip = page.getByTestId("record-filter-chip").filter({ hasText: labels[key].text });
      await expect(chip).toBeVisible();
      const remove = chip.getByRole("button", { name: labels[key].remove, exact: true });
      const measured = await chip.evaluate((element) => {
        const box = (node: Element) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const text = element.querySelector(".filter-chip-label")!;
        const button = element.querySelector("button")!;
        const b = button.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return { chip: box(element), panel: box(element.closest(".records-panel")!), button: box(button), text: text.textContent, textOverflow: text.scrollWidth - text.clientWidth, buttonHit: !!hit && button.contains(hit), viewport: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth };
      });
      evidence.push({ width, key, ...measured });
      if (width < 1280) await page.screenshot({ path: `test-results/verification/n01-records-long-${key}-${width}.png`, fullPage: true });
      expect(measured.text, `${width}/${key} 名稱完整`).toBe(labels[key].text);
      expect(measured.textOverflow, `${width}/${key} 文字不溢出`).toBeLessThanOrEqual(0);
      expect(measured.chip.left, `${width}/${key} 標籤左緣`).toBeGreaterThanOrEqual(measured.panel.left);
      expect(measured.chip.right, `${width}/${key} 標籤右緣在卡片內`).toBeLessThanOrEqual(measured.panel.right);
      expect(measured.button.left, `${width}/${key} 移除鍵在標籤內`).toBeGreaterThanOrEqual(measured.chip.left);
      expect(measured.button.right, `${width}/${key} 移除鍵右緣在標籤內`).toBeLessThanOrEqual(measured.chip.right + 0.5);
      expect(measured.button.right, `${width}/${key} 移除鍵右緣在畫面內`).toBeLessThanOrEqual(measured.viewport);
      expect(Math.min(measured.button.width, measured.button.height), `${width}/${key} 移除鍵觸控尺寸`).toBeGreaterThanOrEqual(width < 1280 ? 44 : 32);
      expect(measured.buttonHit, `${width}/${key} 移除鍵在原位可命中`).toBe(true);
      expect(measured.scroll, `${width}/${key} 沒有整頁水平捲動`).toBeLessThanOrEqual(measured.viewport);

      // 在原位點移除：網址與送出的查詢都不再帶該條件，月份／類型保留，回到第一頁。
      response = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/records" && r.status() === 200);
      await remove.click();
      const sent = new URL((await response).url()).searchParams;
      expect(sent.has(key)).toBe(false);
      expect(sent.has("cursor")).toBe(false);
      expect(sent.get("recordType")).toBe("expense");
      await expect(chip).toHaveCount(0);
      await expect.poll(() => new URL(page.url()).searchParams.has(key)).toBe(false);
      expect(new URL(page.url()).searchParams.get("recordType")).toBe("expense");
      await expect(page.getByTestId("record-filter-chip")).toHaveText(["2025 年 6 月", "支出"]);
    }
  }
  // 短字標籤不受影響：桌面仍是單行 32px 高。
  const shortChip = await page.getByTestId("record-filter-chip").filter({ hasText: /^支出$/ }).boundingBox();
  expect(shortChip!.height).toBeLessThanOrEqual(32.5);
  writeFileSync("test-results/verification/n01-records-long-chips.json", JSON.stringify(evidence, null, 2));
});
