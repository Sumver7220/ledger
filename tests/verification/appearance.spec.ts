import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { prisma } from "../../src/shared/server/db/prisma";
import { createCredentialUser } from "../../src/shared/server/access/provision";
import { ledgerPalettes } from "../../src/styles/ledger-colors";
import { newTestContext, test } from "./support/test";

// 期望色直接取自色票，改配色時不必再手改這支測試（2026-11-22：舊的寫死值已與 bd71244 的配色脫節）。
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).join(", ")})`;
const bluePalette = ledgerPalettes.blue;
const sagePalette = ledgerPalettes.sage;

let state: Awaited<ReturnType<APIRequestContext["storageState"]>>;
const choose = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "外觀", exact: true }).filter({ visible: true }).click();
  await page.getByRole("menuitemradio", { name, exact: false }).click();
};
const visit = async (page: Page, path = "/overview") => {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
};
const root = (page: Page) => page.locator("html");
const background = (page: Page) => page.locator("body").evaluate((element) => getComputedStyle(element).backgroundColor);

test.beforeAll(async ({ request }) => {
  const email = `appearance-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  await createCredentialUser(email, password, "配色驗證");
  expect((await request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  state = await request.storageState();
});
test.beforeEach(async ({ context }) => { await context.addCookies(state.cookies); });
test.afterAll(async () => { await prisma.$disconnect(); });

test("palette and brightness switch independently, persist and sync across tabs without writing ledger data", async ({ page, context }, testInfo) => {
  const mutations: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/v1/") && !["GET", "HEAD"].includes(request.method())) mutations.push(request.url()); });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && /hydration|hydrated|didn't match/i.test(message.text())) errors.push(message.text()); });
  await page.emulateMedia({ colorScheme: "light" });
  await visit(page);
  await expect(root(page)).toHaveAttribute("data-ledger-palette", "sage");
  await choose(page, "藍橙");
  await expect(root(page)).toHaveAttribute("data-ledger-palette", "blue");
  await expect.poll(() => background(page)).toBe(rgb(bluePalette.light.bg));
  await page.getByRole("button", { name: "外觀", exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole("menuitemradio", { name: /藍橙/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
  await expect(page.getByRole("menu")).toHaveCSS("background-color", rgb(bluePalette.light.paper));
  await page.screenshot({ path: testInfo.outputPath("desktop-appearance-menu.png") });
  await page.keyboard.press("Escape");
  await choose(page, "深色");
  await expect(root(page)).toHaveAttribute("data-mantine-color-scheme", "dark");
  await expect.poll(() => background(page)).toBe(rgb(bluePalette.dark.bg));
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(root(page)).toHaveAttribute("data-ledger-palette", "blue");
  await expect(root(page)).toHaveAttribute("data-mantine-color-scheme", "dark");

  const second = await context.newPage();
  await visit(second, "/records");
  await expect(root(second)).toHaveAttribute("data-ledger-palette", "blue");
  await choose(page, "灰綠");
  await expect(root(second)).toHaveAttribute("data-ledger-palette", "sage");
  await expect.poll(() => background(second)).toBe(rgb(sagePalette.dark.bg));
  await choose(page, "藍橙");
  await expect(root(second)).toHaveAttribute("data-ledger-palette", "blue");

  await choose(page, "跟隨系統");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root(page)).toHaveAttribute("data-mantine-color-scheme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root(page)).toHaveAttribute("data-mantine-color-scheme", "dark");
  await expect(root(page)).toHaveAttribute("data-ledger-palette", "blue");
  expect(mutations).toEqual([]);
  expect(errors).toEqual([]);
  await second.close();
});

test("both palettes render in both modes at desktop, tablet and mobile; entry portal shares palette", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await visit(page);
  for (const [device, width, height] of [["desktop", 1440, 1000], ["tablet", 820, 1180], ["mobile", 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    for (const [paletteName, paletteValue] of [["灰綠", "sage"], ["藍橙", "blue"]] as const) {
      await choose(page, paletteName);
      for (const [modeName, modeValue] of [["淺色", "light"], ["深色", "dark"]] as const) {
        await choose(page, modeName);
        await expect(root(page)).toHaveAttribute("data-ledger-palette", paletteValue);
        await expect(root(page)).toHaveAttribute("data-mantine-color-scheme", modeValue);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`${device}-${paletteValue}-${modeValue}.png`), fullPage: true });
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await choose(page, "藍橙");
  await page.getByRole("button", { name: "外觀", exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole("menu")).toHaveCSS("opacity", "1");
  await expect(page.getByRole("menu")).toHaveCSS("background-color", rgb(bluePalette.dark.paper));
  await page.screenshot({ path: testInfo.outputPath("mobile-appearance-menu.png") });
  await page.keyboard.press("Escape");
  await choose(page, "淺色");
  await page.getByRole("button", { name: "＋記帳", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("項目", { exact: true })).toBeVisible();
  const save = dialog.getByRole("button", { name: "儲存", exact: true });
  await expect(save).toBeEnabled();
  await page.mouse.move(0, 0);
  await expect(save).toHaveCSS("background-color", rgb(bluePalette.light["primary-fill"]));
  await save.hover();
  await expect(save).toHaveCSS("background-color", rgb(bluePalette.light["primary-fill-hover"]));
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("mobile-blue-entry.png"), fullPage: true });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  for (const path of ["/records", "/analysis", "/scheduled", "/settings"]) {
    await visit(page, path);
    await expect(root(page)).toHaveAttribute("data-ledger-palette", "blue");
    await expect.poll(() => background(page)).toBe(rgb(bluePalette.light.bg));
  }
});

test("keyboard selection and restricted storage remain usable; stored palette applies before hydration", async ({ page, browser, baseURL }, testInfo) => {
  await visit(page);
  const trigger = page.getByRole("button", { name: "外觀", exact: true }).filter({ visible: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const blue = page.getByRole("menuitemradio", { name: "藍橙", exact: true });
  for (let index = 0; index < 7 && !(await blue.evaluate((element) => element === document.activeElement)); index++) await page.keyboard.press("ArrowDown");
  await expect(blue).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(root(page)).toHaveAttribute("data-ledger-palette", "blue");
  await trigger.click();
  await expect(page.getByRole("menuitemradio", { name: /藍橙/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  const initial = await newTestContext(browser, { storageState: {
    cookies: state.cookies,
    origins: [{ origin: baseURL!, localStorage: [{ name: "ledger-palette", value: "blue" }, { name: "mantine-color-scheme-value", value: "light" }] }],
  } });
  const cold = await initial.newPage();
  await cold.route("**/_next/static/**/*.js*", (route) => route.abort());
  await cold.goto(baseURL! + "/overview", { waitUntil: "domcontentloaded" });
  await expect(root(cold)).toHaveAttribute("data-ledger-palette", "blue");
  await expect.poll(() => background(cold)).toBe(rgb(bluePalette.light.bg));
  await cold.screenshot({ path: testInfo.outputPath("blue-before-hydration.png") });
  await initial.close();

  await page.addInitScript(() => {
    Storage.prototype.getItem = function () { throw new DOMException("Blocked", "SecurityError"); };
    Storage.prototype.setItem = function () { throw new DOMException("Blocked", "SecurityError"); };
  });
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(root(page)).toHaveAttribute("data-ledger-palette", "sage");
  await choose(page, "藍橙");
  await expect(root(page)).toHaveAttribute("data-ledger-palette", "blue");
});
