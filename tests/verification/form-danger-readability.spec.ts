import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import type { Schemas } from "../../src/contracts";

// A4（F04／F05）：四種配色 × 明暗，以實際 computed style 量測輸入框、焦點與危險操作。
// 半透明／color-mix 依實際底色合成後再算對比；結果寫成 JSON，截圖另附灰階版本。
const outDir = "test-results/verification/a4";
const combos = [["sage", "light"], ["sage", "dark"], ["blue", "light"], ["blue", "dark"]] as const;
type Combo = typeof combos[number];
type Row = { combo: string; target: string; state: string; kind: "text" | "non-text"; fg: string; bg: string; ratio: number; minimum: number; pass: boolean; note?: string };
const rows: Row[] = [];
const geometry: Array<{ combo: string; target: string; before: string; after: string; same: boolean }> = [];
const cues: Array<{ combo: string; target: string; cue: string; present: boolean }> = [];

let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
let transactionId = "";

// 在頁面內解析顏色、沿祖先合成底色。color-mix 的 computed 值會序列化成 color(srgb …)。
const pageHelpers = () => {
  type RGBA = [number, number, number, number];
  const parse = (value: string): RGBA | null => {
    if (!value || value === "transparent") return [0, 0, 0, 0];
    let m = value.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0]!, p[1]!, p[2]!, p[3] ?? 1]; }
    m = value.match(/^color\(srgb ([^)]+)\)$/);
    if (m) { const p = m[1]!.split(/[\s/]+/).filter(Boolean).map(Number); return [p[0]! * 255, p[1]! * 255, p[2]! * 255, p[3] ?? 1]; }
    return null;
  };
  const over = (top: RGBA, under: RGBA): RGBA => {
    const a = top[3] + under[3] * (1 - top[3]);
    if (a === 0) return [0, 0, 0, 0];
    return [0, 1, 2].map((i) => (top[i]! * top[3] + under[i]! * under[3] * (1 - top[3])) / a).concat(a) as RGBA;
  };
  // 元素「後面」的底色：從起點往上把每層背景疊起來，直到不透明。
  const backdrop = (start: Element | null): RGBA => {
    const layers: RGBA[] = [];
    for (let el = start; el; el = el.parentElement) {
      const bg = parse(getComputedStyle(el).backgroundColor);
      if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
    }
    let color: RGBA = [255, 255, 255, 1];
    for (const layer of layers.reverse()) color = over(layer, color);
    return color;
  };
  const lum = (c: RGBA) => [c[0], c[1], c[2]].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  const ratio = (a: RGBA, b: RGBA) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const hex = (c: RGBA) => "#" + [c[0], c[1], c[2]].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  // 前景色若半透明，先疊在它所在的底色上。
  const solid = (value: string, under: RGBA) => over(parse(value) ?? [0, 0, 0, 1], under);
  (window as unknown as { __a4: unknown }).__a4 = { parse, backdrop, ratio, hex, solid };
};

type Measure = { fg: string; bg: string; ratio: number; note?: string };

async function measure(locator: Locator, what: "text" | "border" | "outline" | "input-focus"): Promise<Measure> {
  // 先等兩個畫格：reduced-motion 下所有屬性仍有 0.01ms transition，剛取得焦點的瞬間會讀到初始外框。
  await locator.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  return locator.evaluate((el, what) => {
    const h = (window as unknown as { __a4: { backdrop(e: Element | null): number[]; ratio(a: number[], b: number[]): number; hex(c: number[]): string; solid(v: string, u: number[]): number[] } }).__a4;
    const cs = getComputedStyle(el);
    if (what === "text") {
      const bg = h.backdrop(el); const fg = h.solid(cs.color, bg);
      return { fg: h.hex(fg), bg: h.hex(bg), ratio: h.ratio(fg, bg) };
    }
    if (what === "border") {
      const bg = h.backdrop(el.parentElement); const fg = h.solid(cs.borderTopColor, bg);
      return { fg: h.hex(fg), bg: h.hex(bg), ratio: h.ratio(fg, bg), note: `border ${cs.borderTopWidth} ${cs.borderTopStyle}` };
    }
    if (what === "input-focus") {
      const bg = h.backdrop(el.parentElement); const fg = h.solid(cs.borderTopColor, bg);
      return { fg: h.hex(fg), bg: h.hex(bg), ratio: h.ratio(fg, bg), note: `border ${cs.borderTopWidth}; shadow ${cs.boxShadow}; ring-matches-border=${cs.boxShadow.startsWith(cs.borderTopColor)}` };
    }
    // 外框落在元件外側（offset ≥ 0）時，背後是父層；內縮時是元件本身。
    const offset = Number.parseFloat(cs.outlineOffset);
    const bg = h.backdrop(offset >= 0 ? el.parentElement : el); const fg = h.solid(cs.outlineColor, bg);
    return { fg: h.hex(fg), bg: h.hex(bg), ratio: h.ratio(fg, bg), note: `outline ${cs.outlineWidth} ${cs.outlineStyle} offset ${cs.outlineOffset}; focus-visible=${el.matches(":focus-visible")}; class=${String((el as HTMLElement).className).slice(0, 80)}` };
  }, what);
}

function record(combo: Combo, target: string, stateName: string, kind: Row["kind"], m: Measure, minimum = kind === "text" ? 4.5 : 3) {
  rows.push({ combo: combo.join("/"), target, state: stateName, kind, fg: m.fg, bg: m.bg, ratio: Math.round(m.ratio * 100) / 100, minimum, pass: m.ratio >= minimum, note: m.note });
}

const box = (locator: Locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); return `${r.x.toFixed(1)},${r.y.toFixed(1)} ${r.width.toFixed(1)}×${r.height.toFixed(1)}`; });

async function open(page: Page, combo: Combo, path: string) {
  await page.emulateMedia({ colorScheme: combo[1], reducedMotion: "reduce" });
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await page.evaluate(pageHelpers);
  await expect(page.locator("html")).toHaveAttribute("data-ledger-palette", combo[0]);
  await expect(page.locator("html")).toHaveAttribute("data-mantine-color-scheme", combo[1]);
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${outDir}/${name}.png` });
  // 灰階版本：用 DevTools 視覺模擬，不改 DOM，也不影響 fixed 的 Modal／Drawer 定位。
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedVisionDeficiency", { type: "achromatopsia" });
  await page.screenshot({ path: `${outDir}/${name}-gray.png` });
  await cdp.send("Emulation.setEmulatedVisionDeficiency", { type: "none" });
  await cdp.detach();
}

// Tab 直到焦點落在符合條件的元素；回傳該元素。
async function tabTo(page: Page, match: (el: Element) => boolean, limit = 40) {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press("Tab");
    const hit = await page.evaluate(`(${match.toString()})(document.activeElement)`);
    if (hit) return page.locator(":focus");
  }
  throw new Error("tab target not reached");
}


// 焦點實際畫在哪：Switch 畫在 track、Segmented 畫在 label、其餘畫在元素本身。
async function focusIndicator(page: Page): Promise<Measure & { where: string }> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  return page.evaluate(() => {
    const h = (window as unknown as { __a4: { backdrop(e: Element | null): number[]; ratio(a: number[], b: number[]): number; hex(c: number[]): string; solid(v: string, u: number[]): number[] } }).__a4;
    const active = document.activeElement as HTMLElement;
    let target: HTMLElement = active;
    if (active.classList.contains("mantine-Switch-input")) target = active.parentElement!.querySelector(".mantine-Switch-track") as HTMLElement;
    else if (active.classList.contains("mantine-SegmentedControl-input")) target = active.nextElementSibling as HTMLElement;
    const cs = getComputedStyle(target);
    const where = String(target.className).split(" ").find((c) => c.startsWith("mantine-") && !c.startsWith("mantine-focus") && c !== "mantine-active") ?? target.tagName;
    if (cs.outlineStyle === "none" || cs.outlineWidth === "0px") {
      const bg = h.backdrop(target.parentElement); const own = h.backdrop(target);
      return { where, fg: h.hex(own), bg: h.hex(bg), ratio: h.ratio(own, bg), note: `no outline; background change only (${cs.backgroundColor})` };
    }
    const offset = Number.parseFloat(cs.outlineOffset);
    const bg = h.backdrop(offset >= 0 ? target.parentElement : target); const fg = h.solid(cs.outlineColor, bg);
    return { where, fg: h.hex(fg), bg: h.hex(bg), ratio: h.ratio(fg, bg), note: `outline ${cs.outlineWidth} ${cs.outlineStyle} offset ${cs.outlineOffset}` };
  });
}

test.beforeAll(async ({ request }, workerInfo) => {
  // 只有第一個 worker 清空上次結果；失敗後重啟的 worker（index > 0）要保留前面已寫的檔。
  if (workerInfo.workerIndex === 0) rmSync(`${outDir}/parts`, { recursive: true, force: true });
  mkdirSync(`${outDir}/parts`, { recursive: true });
  const email = `a4-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "A4 驗證");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  const settings = await (await request.get("/api/v1/settings")).json() as Schemas["Settings"];
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const ledgerId = (await prisma.ledger.findUniqueOrThrow({ where: { ownerUserId: user.id } })).id;
  const categoryId = settings.defaults.category!.categoryId;
  const paymentSourceId = settings.defaults.paymentSource!.paymentSourceId;
  transactionId = (await prisma.transaction.create({ data: { ledgerId, kind: "expense", title: "A4 刪除測試", amount: 120, categoryId, paymentSourceId, paymentMethod: "cash", createdVia: "web", transactionDate: new Date("2026-11-05") } })).id;
  expect((await request.post("/api/v1/shortcut-tokens")).status()).toBe(201);
  expect((await request.post("/api/v1/invite")).status()).toBe(201);
  const plan = await request.post("/api/v1/plans/fixed", { data: { name: "A4 固定", plannedAmount: 300, categoryId, paymentSourceId, paymentMethod: "cash", dayOfMonth: 5, startMonth: "2026-11", active: true } });
  expect(plan.status(), await plan.text()).toBe(201);
  state = await request.storageState();
});
// 失敗會讓 worker 重啟、清掉模組變數，所以每個測試各自把結果寫檔，最後由 summary 彙整。
test.beforeEach(async ({ context }) => {
  rows.length = 0; geometry.length = 0; cues.length = 0;
  await context.addCookies(state.cookies);
});
test.afterEach(async ({}, testInfo) => {
  if (rows.length || geometry.length || cues.length) writeFileSync(`${outDir}/parts/${testInfo.testId}.json`, JSON.stringify({ rows, geometry, cues }));
});
test.afterAll(async () => { await prisma.$disconnect(); });

for (const combo of combos) {
  const name = combo.join("-");
  test.describe(`A4 ${name}`, () => {
    test.beforeEach(async ({ context }) => {
      await context.addInitScript((palette) => { try { localStorage.setItem("ledger-palette", palette); } catch { /* 無儲存時維持預設 */ } }, combo[0]);
    });

    test("entry form: borders, focus and errors", async ({ page }) => {
      await open(page, combo, "/overview");
      await page.getByRole("button", { name: "＋ 記一筆" }).click();
      const sheet = page.getByRole("dialog", { name: "記一筆" });
      await expect(sheet).toBeVisible();
      await sheet.locator(".entry-defaults").click();
      const fields: Array<[string, Locator]> = [
        ["項目 TextInput", sheet.getByRole("textbox", { name: /項目/ })],
        ["金額", sheet.locator('input[name="amount"]')],
        ["付款來源 Select", sheet.getByRole("textbox", { name: "付款來源" }).or(sheet.locator('input[aria-label="付款來源"]')).first()],
        ["日期 DatePickerInput", sheet.locator(".entry-transaction-date .mantine-Input-input")],
      ];
      for (const [label, field] of fields) {
        await expect(field, label).toBeVisible();
        record(combo, label, "default", "non-text", await measure(field, "border"));
        await field.hover();
        record(combo, label, "hover", "non-text", await measure(field, "border"));
        const before = await box(field);
        await field.focus();
        const focused = await measure(field, "input-focus");
        record(combo, label, "focus", "non-text", focused);
        const after = await box(field);
        geometry.push({ combo: name, target: label, before, after, same: before === after });
        cues.push({ combo: name, target: label, cue: "focus 內圈（inset shadow）與邊界同為焦點色", present: /inset/.test(focused.note ?? "") && /ring-matches-border=true/.test(focused.note ?? "") });
        await field.blur();
      }
      // 項目有填、金額為 0 → 走 App 自己的欄位錯誤（空白會被瀏覽器原生 required 擋下）
      await fields[0]![1].fill("A4 錯誤");
      await fields[1]![1].fill("0");
      await sheet.getByRole("button", { name: "儲存", exact: false }).last().click();
      const error = sheet.locator(".mantine-InputWrapper-error").first();
      await expect(error).toBeVisible();
      record(combo, "欄位錯誤文字", "error", "text", await measure(error, "text"));
      const marker = await error.evaluate((el) => { const s = getComputedStyle(el, "::before"); return { content: s.content, mask: s.maskImage || s.webkitMaskImage, width: s.width }; });
      cues.push({ combo: name, target: "欄位錯誤", cue: `警示符號 ::before（content=${marker.content}）`, present: marker.content === '""' && /svg/.test(marker.mask) });
      const errorInput = sheet.locator(".mantine-Input-wrapper[data-error] .mantine-Input-input").first();
      // App 送出後會聚焦第一個錯誤欄位；先失焦才是未聚焦的錯誤狀態。
      await errorInput.evaluate((el) => (el as HTMLElement).blur());
      record(combo, "錯誤欄位邊界", "error", "non-text", await measure(errorInput, "border"));
      const beforeErr = await box(errorInput);
      await errorInput.focus();
      const errorFocus = await measure(errorInput, "input-focus");
      record(combo, "錯誤欄位邊界", "error+focus", "non-text", errorFocus);
      cues.push({ combo: name, target: "錯誤欄位 focus", cue: "改用焦點色粗框（不與紅框混色）", present: /ring-matches-border=true/.test(errorFocus.note ?? "") });
      geometry.push({ combo: name, target: "錯誤欄位", before: beforeErr, after: await box(errorInput), same: beforeErr === await box(errorInput) });
      await shot(page, `${name}-entry-error-focus`);

      // 鍵盤焦點：記帳類型分頁（Mantine Button）、取消按鈕
      await sheet.locator(".entry-type-tabs button").first().focus();
      await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      const tab = page.locator(":focus");
      record(combo, "類型分頁 Button", "focus-visible", "non-text", await measure(tab, "outline"));
      const cancel = sheet.getByRole("button", { name: "取消" });
      await cancel.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      if (await cancel.evaluate((el) => el === document.activeElement)) record(combo, "取消 Button", "focus-visible", "non-text", await measure(cancel, "outline"));
    });

    test("save toast keeps a light focus ring on the filled surface", async ({ page }) => {
      await open(page, combo, "/overview");
      await page.getByRole("button", { name: "＋ 記一筆" }).click();
      const sheet = page.getByRole("dialog", { name: "記一筆" });
      await sheet.getByRole("textbox", { name: /項目/ }).fill("A4 通知");
      await sheet.locator('input[name="amount"]').fill("35");
      await sheet.getByRole("button", { name: "儲存", exact: false }).last().click();
      const toastButton = page.locator(".save-toast button").first();
      await expect(toastButton).toBeVisible();
      await toastButton.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      if (!(await toastButton.evaluate((el) => el === document.activeElement))) await toastButton.evaluate((el) => (el as HTMLElement).focus({ focusVisible: true } as FocusOptions));
      record(combo, "儲存通知按鈕", "focus-visible", "non-text", await measure(toastButton, "outline"));
      record(combo, "儲存通知按鈕文字", "default", "text", await measure(toastButton, "text"));
      await toastButton.hover();
      record(combo, "儲存通知按鈕文字", "hover", "text", await measure(toastButton, "text"));
      await shot(page, `${name}-save-toast-focus`);
    });

    test("transaction delete: trigger, confirm, hover and focus", async ({ page }) => {
      await open(page, combo, `/records/${transactionId}`);
      const trigger = page.locator(".transaction-delete");
      await expect(trigger).toBeVisible();
      cues.push({ combo: name, target: "交易刪除", cue: "垃圾桶圖示", present: await trigger.locator("svg.lucide-trash-2, svg.lucide-trash2").count() > 0 });
      record(combo, "刪除（subtle）", "default", "text", await measure(trigger, "text"));
      await trigger.hover();
      record(combo, "刪除（subtle）", "hover", "text", await measure(trigger, "text"));
      await trigger.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      if (await trigger.evaluate((el) => el === document.activeElement)) record(combo, "刪除（subtle）", "focus-visible", "non-text", await measure(trigger, "outline"));
      await trigger.click();
      const confirm = page.getByRole("button", { name: /確認刪除|再試一次/ });
      await expect(confirm).toBeVisible();
      await expect(confirm).toBeEnabled();
      cues.push({ combo: name, target: "確認刪除", cue: "垃圾桶圖示", present: await confirm.locator("svg").count() > 0 });
      record(combo, "確認刪除（filled）", "default", "text", await measure(confirm, "text"));
      await confirm.hover();
      record(combo, "確認刪除（filled）", "hover", "text", await measure(confirm, "text"));
      await page.mouse.move(0, 0);
      await confirm.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
      if (await confirm.evaluate((el) => el === document.activeElement)) record(combo, "確認刪除（filled）", "focus-visible", "non-text", await measure(confirm, "outline"));
      await shot(page, `${name}-transaction-delete`);
    });

    test("settings: shortcut revoke and invite void", async ({ page }) => {
      await open(page, combo, "/settings");
      const revoke = page.getByRole("button", { name: /^撤銷建立於/ }).first();
      await expect(revoke).toBeVisible();
      record(combo, "捷徑撤銷（subtle）", "default", "text", await measure(revoke, "text"));
      await revoke.hover();
      record(combo, "捷徑撤銷（subtle）", "hover", "text", await measure(revoke, "text"));
      await revoke.click();
      const revokeModal = page.getByRole("dialog", { name: "撤銷這組捷徑？" });
      const revokeConfirm = revokeModal.getByRole("button", { name: "撤銷", exact: true });
      await expect(revokeConfirm).toBeVisible();
      cues.push({ combo: name, target: "捷徑撤銷確認", cue: "不加垃圾桶（非刪除）", present: await revokeConfirm.locator("svg").count() === 0 });
      record(combo, "捷徑撤銷確認（filled）", "default", "text", await measure(revokeConfirm, "text"));
      await revokeConfirm.hover();
      record(combo, "捷徑撤銷確認（filled）", "hover", "text", await measure(revokeConfirm, "text"));
      await page.mouse.move(0, 0);
      await tabTo(page, (el) => el.textContent?.trim() === "撤銷" && !!el.closest('[role="dialog"]'));
      record(combo, "捷徑撤銷確認（filled）", "focus-visible", "non-text", await measure(revokeConfirm, "outline"));
      await shot(page, `${name}-shortcut-revoke`);
      await revokeModal.getByRole("button", { name: "取消" }).click();
      await expect(revokeModal).toBeHidden();

      const voidButton = page.locator(".invite-card").getByRole("button", { name: "作廢" });
      await expect(voidButton).toBeVisible();
      record(combo, "邀請作廢（subtle）", "default", "text", await measure(voidButton, "text"));
      await voidButton.hover();
      record(combo, "邀請作廢（subtle）", "hover", "text", await measure(voidButton, "text"));
      await voidButton.click();
      const inviteModal = page.getByRole("dialog", { name: "作廢這組邀請？" });
      const voidConfirm = inviteModal.getByRole("button", { name: "作廢", exact: true });
      await expect(voidConfirm).toBeVisible();
      record(combo, "邀請作廢確認（filled）", "default", "text", await measure(voidConfirm, "text"));
      await voidConfirm.hover();
      record(combo, "邀請作廢確認（filled）", "hover", "text", await measure(voidConfirm, "text"));
      await page.mouse.move(0, 0);
      await shot(page, `${name}-invite-void`);
      await inviteModal.getByRole("button", { name: "取消" }).click();
    });

    test("fixed plan delete from menu", async ({ page }) => {
      await open(page, combo, "/scheduled");
      await page.getByRole("button", { name: "管理「A4 固定」" }).click();
      const item = page.getByRole("menuitem", { name: "刪除計畫" });
      await expect(item).toBeVisible();
      cues.push({ combo: name, target: "刪除計畫選單", cue: "垃圾桶圖示", present: await item.locator("svg").count() > 0 });
      record(combo, "刪除計畫選單項", "default", "text", await measure(item.locator(".mantine-Menu-itemLabel"), "text"));
      await item.hover();
      record(combo, "刪除計畫選單項", "hover", "text", await measure(item.locator(".mantine-Menu-itemLabel"), "text"));
      await item.click();
      const confirm = page.getByRole("dialog").getByRole("button", { name: "確認刪除" });
      await expect(confirm).toBeVisible();
      cues.push({ combo: name, target: "確認刪除計畫", cue: "垃圾桶圖示", present: await confirm.locator("svg").count() > 0 });
      record(combo, "確認刪除計畫（filled）", "default", "text", await measure(confirm, "text"));
      await shot(page, `${name}-plan-delete`);
    });

    test("keyboard focus on switch, segmented, action icon, menu, radio and checkbox", async ({ page }) => {
      const check = async (target: string) => { const m = await focusIndicator(page); record(combo, `${target}（${m.where}）`, "focus-visible", "non-text", m); };
      // 階段 4 起分析頁預設為單月去向；Switch（同時顯示收入）與其後的 SegmentedControl（支出結構依據）在趨勢模式。
      await open(page, combo, "/analysis?view=trend");
      await tabTo(page, (el) => el.classList.contains("mantine-Switch-input"));
      await check("Switch");
      await tabTo(page, (el) => el.classList.contains("mantine-SegmentedControl-input"));
      await check("SegmentedControl");

      await open(page, combo, "/scheduled");
      await tabTo(page, (el) => el.getAttribute("aria-label") === "外觀");
      await check("外觀 ActionIcon");
      await tabTo(page, (el) => el.getAttribute("aria-label") === "管理「A4 固定」");
      await check("管理 ActionIcon");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menu")).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("menuitem");
      await check("Menu.Item");
      await shot(page, `${name}-menu-keyboard`);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "管理「A4 固定」" }).click();
      await page.getByRole("menuitem", { name: "調整金額" }).click();
      await tabTo(page, (el) => el.classList.contains("mantine-Radio-radio"));
      await check("Radio");
      await page.getByRole("button", { name: "取消" }).first().click();
      await page.getByRole("button", { name: "新增固定支出" }).click();
      await tabTo(page, (el) => el.classList.contains("mantine-Checkbox-input"), 60);
      await check("Checkbox");
    });
  });
}

test("summary: every measured pair passes and every cue is present", () => {
  for (const file of readdirSync(`${outDir}/parts`)) {
    const part = JSON.parse(readFileSync(`${outDir}/parts/${file}`, "utf8")) as { rows: Row[]; geometry: typeof geometry; cues: typeof cues };
    rows.push(...part.rows); geometry.push(...part.geometry); cues.push(...part.cues);
  }
  writeFileSync(`${outDir}/measurements.json`, JSON.stringify({ rows, geometry, cues }, null, 2));
  const failed = rows.filter((row) => !row.pass);
  const missing = cues.filter((cue) => !cue.present);
  const moved = geometry.filter((item) => !item.same);
  expect.soft(failed, JSON.stringify(failed, null, 1)).toEqual([]);
  expect.soft(missing, JSON.stringify(missing, null, 1)).toEqual([]);
  expect.soft(moved, JSON.stringify(moved, null, 1)).toEqual([]);
  expect(rows.length).toBeGreaterThan(100);
});
