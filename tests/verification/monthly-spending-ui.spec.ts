// N01 階段 4：分析頁單月去向的畫面驗證（specs/changes/2026-11-15-monthly-spending.md）。
// 1. 320／390／820／1024／1440 × 兩種配色 × 淺色／深色：整頁無水平溢位、長名稱換行不截斷、大金額不被擠出，存截圖。
// 2. 鍵盤：只用 Tab／方向鍵／Enter 切模式依據、排序、展開，下鑽到紀錄再返回分析；手機寬度量 44px 觸控目標。
// 約 1 MiB 回應的效能量測不在這裡：它須關閉 trace、獨立執行，見 tests/performance/monthly-spending-large.spec.ts（技術計畫第 22.3 節）。
// 伺服器時鐘為測試預設 2026-11-25（台北），所選月份 2026-11 為本月。
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";
import { test } from "./support/test";

const OUT = "test-results/verification/n01-s4";
const LONG_MERCHANT = "全聯福利中心台北市中正區重慶南路一段超長分店名稱示範ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LONG_TITLE = "非常長的項目名稱用來確認在三百二十像素寬的手機上會換行而不是把金額擠出畫面之外";

type Account = { email: string; password: string; state: Awaited<ReturnType<APIRequestContext["storageState"]>>; ledgerId: string };

async function account(request: APIRequestContext, label: string): Promise<Account> {
  const email = `n01-ui-${label}-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, `花費去向畫面 ${label}`);
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  // 帳本在第一次呼叫 API 時建立。
  expect((await request.get("/api/v1/settings")).ok()).toBe(true);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  return { email, password, state: await request.storageState(), ledgerId };
}

const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "外觀", exact: true }).filter({ visible: true }).click();
  await page.getByRole("menuitemradio", { name, exact: false }).click();
};
const spendingList = (page: Page) => page.getByRole("region", { name: "花在哪裡", exact: true }).getByRole("list", { name: "花費去向列表", exact: true });
const topRows = (page: Page) => spendingList(page).locator(":scope > li");
async function openMonth(page: Page, query: string) {
  const response = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/v1/analysis/month" && item.status() === 200);
  await page.goto(`/analysis?${query}`);
  await response;
  await expect(page.getByRole("status", { name: "正在載入分析" })).toHaveCount(0);
  await expect(spendingList(page)).toBeVisible();
}

test.afterAll(async () => { await prisma.$disconnect(); });

test.describe("畫面與鍵盤", () => {
  let user: Account;

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    user = await account(request, "layout");
    const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
    const sourceId = settings.defaults.paymentSource!.paymentSourceId;
    const food = (await prisma.category.create({ data: { ledgerId: user.ledgerId, kind: "expense", name: "餐飲日常與外食非常長的分類名稱" } })).id;
    const breakfast = (await prisma.category.create({ data: { ledgerId: user.ledgerId, kind: "expense", name: "早餐", parentId: food } })).id;
    const travel = (await prisma.category.create({ data: { ledgerId: user.ledgerId, kind: "expense", name: "交通" } })).id;
    const gifts = (await prisma.category.create({ data: { ledgerId: user.ledgerId, kind: "expense", name: "禮物" } })).id;
    const others = await Promise.all(Array.from({ length: 9 }, (_, index) => prisma.category.create({ data: { ledgerId: user.ledgerId, kind: "expense", name: `其他分類 ${index + 1}` } })));
    const tx = (date: string, amount: number, title: string, categoryId: string, merchant: string | null) => ({
      ledgerId: user.ledgerId, kind: "expense" as const, amount, title, merchant, categoryId, paymentSourceId: sourceId, paymentMethod: "cash" as const, createdVia: "web" as const, transactionDate: new Date(`${date}T00:00:00Z`),
    });
    await prisma.transaction.createMany({ data: [
      tx("2026-11-03", 98_765_432, LONG_TITLE, food, LONG_MERCHANT),
      tx("2026-11-05", 120, "蛋餅", breakfast, "全家"),
      tx("2026-11-08", 480, "高鐵", travel, null),
      tx("2026-11-28", 1_000, "未來日期的票", travel, "台鐵"),
      tx("2026-10-04", 900, "生日禮物", gifts, "誠品"),
      tx("2026-10-06", 300, "高鐵", travel, null),
      ...others.map((category, index) => tx(`2026-11-${String(10 + index).padStart(2, "0")}`, 100 + index * 10, `雜支 ${index + 1}`, category.id, `商店 ${index + 1}`)),
    ] });
    const gift = await prisma.transaction.findFirstOrThrow({ where: { ledgerId: user.ledgerId, title: "生日禮物" } });
    await prisma.refund.create({ data: { ledgerId: user.ledgerId, transactionId: gift.id, amount: 200, selfAmount: 200, createdVia: "web", refundDate: new Date("2026-11-12T00:00:00Z") } });
  });
  test.beforeEach(async ({ context }) => { await context.addCookies(user.state.cookies); });

  test("五種寬度、兩種配色與明暗：無水平溢位、長名稱與大金額完整", async ({ page }) => {
    test.setTimeout(300_000);
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openMonth(page, "month=2026-11&all=1");
    const results: Array<Record<string, unknown>> = [];
    for (const width of [320, 390, 820, 1024, 1440]) {
      await page.setViewportSize({ width, height: width >= 1024 ? 1000 : 900 });
      for (const [paletteName, palette] of [["灰綠", "sage"], ["藍橙", "blue"]] as const) {
        await choose(page, paletteName);
        for (const [modeName, mode] of [["淺色", "light"], ["深色", "dark"]] as const) {
          await choose(page, modeName);
          await expect(page.locator("html")).toHaveAttribute("data-ledger-palette", palette);
          await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", mode);
          await page.keyboard.press("Escape");
          const check = await page.evaluate(() => {
            const main = document.querySelector("main")!;
            const rows = [...document.querySelectorAll<HTMLElement>(".analysis-row-main")].filter((element) => element.offsetParent);
            const overflowRows = rows.filter((row) => row.scrollWidth > row.clientWidth + 1 || [...row.children].some((child) => {
              const box = child.getBoundingClientRect(); const outer = row.getBoundingClientRect();
              return box.right > outer.right + 1 || box.left < outer.left - 1;
            })).map((row) => row.getAttribute("aria-label"));
            const clipped = [...document.querySelectorAll<HTMLElement>(".analysis-row-name, .analysis-hero-value, .analysis-compare-bars strong")].filter((element) => element.offsetParent && element.scrollWidth > element.clientWidth + 1).map((element) => element.textContent);
            return { pageOverflow: document.documentElement.scrollWidth - window.innerWidth, mainOverflow: main.scrollWidth - main.clientWidth, overflowRows, clipped };
          });
          results.push({ width, palette, mode, ...check });
          expect(check.pageOverflow, `${width}px ${palette} ${mode} 整頁水平溢位`).toBeLessThanOrEqual(0);
          expect(check.overflowRows, `${width}px 列內容超出`).toEqual([]);
          expect(check.clipped, `${width}px 文字被截斷`).toEqual([]);
          await expect(topRows(page).filter({ hasText: LONG_MERCHANT.slice(0, 6) }).or(topRows(page).first())).toBeVisible();
          await page.screenshot({ path: `${OUT}/analysis-${width}-${palette}-${mode}.png`, fullPage: true });
        }
      }
    }
    // 商家模式的長名稱與趨勢模式（結束月份為本月）在最窄寬度另存一張。
    await page.setViewportSize({ width: 320, height: 900 });
    await choose(page, "灰綠"); await choose(page, "淺色"); await page.keyboard.press("Escape");
    await openMonth(page, "month=2026-11&by=merchant&all=1");
    await expect(topRows(page).filter({ hasText: LONG_MERCHANT })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${OUT}/analysis-320-merchant-long.png`, fullPage: true });
    await page.goto("/analysis?fromMonth=2026-06&toMonth=2026-11");
    // A02：未結束的月份改在長條上標示，不再有「月份尚未結束」句子。
    await expect(page.getByLabel(/^2026 年 11 月：支出.*月份未結束/)).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${OUT}/trend-320-current-month.png`, fullPage: true });
    writeFileSync(`${OUT}/layout.json`, JSON.stringify(results, null, 2));
  });

  test("鍵盤操作與手機觸控目標", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openMonth(page, "month=2026-11");
    // 手機前 5 列（A02）；控制項與每列主連結 ≥ 44px。
    await expect(topRows(page)).toHaveCount(5);
    const targets = await page.evaluate(() => {
      const items = [
        ...[...document.querySelectorAll<HTMLElement>(".analysis-page .mantine-SegmentedControl-label")],
        ...[...document.querySelectorAll<HTMLElement>(".analysis-row-main, .analysis-expand, .analysis-row-toggle, .analysis-sort")].filter((element) => element.offsetParent),
        ...[...document.querySelectorAll<HTMLElement>(".month-switcher button")],
      ];
      return items.map((element) => { const box = element.getBoundingClientRect(); return { text: (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 30), width: Math.round(box.width), height: Math.round(box.height) }; });
    });
    const small = targets.filter((target) => target.width < 44 || target.height < 44);
    expect(small, "小於 44px 的觸控目標").toEqual([]);
    writeFileSync(`${OUT}/touch-targets-390.json`, JSON.stringify(targets, null, 2));

    // 鍵盤：彙總依據 → 商家（方向鍵），排序選單 → 筆數（Enter 打開、方向鍵、Enter），展開全部（Enter），以 Enter 開第一列。
    await page.setViewportSize({ width: 1440, height: 1000 });
    const by = page.getByRole("radiogroup", { name: "彙總依據" });
    await by.getByRole("radio", { checked: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(by.getByRole("radio", { name: "商家" })).toBeChecked();
    const sort = page.getByRole("button", { name: /^排序：/ });
    await sort.focus();
    await page.keyboard.press("Enter");
    // Mantine Menu 打開後焦點先在選單上，按一次向下才到第一項。
    await expect(page.getByRole("menu", { name: "排序" })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitemradio", { name: "金額" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitemradio", { name: "筆數" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(sort).toHaveAccessibleName("排序：筆數");
    await expect(sort).toBeFocused();
    await expect.poll(() => new URL(page.url()).search).toBe("?month=2026-11&by=merchant&sort=count");
    const expand = page.getByRole("button", { name: /^顯示全部/ });
    await expand.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "收合" })).toHaveAttribute("aria-expanded", "true");
    const firstLink = topRows(page).first().getByRole("link").first();
    await firstLink.focus();
    await expect(firstLink).toBeFocused();
    await page.screenshot({ path: `${OUT}/keyboard-focus-row.png` });
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/records");
    const back = page.getByRole("link", { name: "返回花費分析", exact: true });
    await expect(back).toBeVisible();
    const box = await back.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await back.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/analysis");
    await expect.poll(() => new URL(page.url()).search).toBe("?month=2026-11&by=merchant&sort=count&all=1");
    await expect(page.getByRole("button", { name: /^排序：/ })).toHaveAccessibleName("排序：筆數");
    await expect(page.getByRole("button", { name: "收合" })).toBeVisible();
  });
});
