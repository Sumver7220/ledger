// 權威 DSL：specs/truth/features/frontend/導覽與版面/dsl.md「記帳表單的數字鍵盤與載入（2026-12-24）」。
import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import type { FrontendWorld } from "../support/world";

const SETTINGS_PATH = "**/api/v1/settings";
const entryForm = (page: Page) => page.locator('[aria-label="記一筆"]');
const keypad = (page: Page) => entryForm(page).getByRole("group", { name: "金額鍵盤" });

/** 表單高度與鍵盤位置；等開啟動畫停下來再量。 */
async function layout(page: Page) {
  const read = () => entryForm(page).evaluate((form) => {
    const pad = form.querySelector(".entry-keypad")!.getBoundingClientRect();
    return { top: Math.round(form.getBoundingClientRect().top), pad: Math.round(pad.top), padHeight: Math.round(pad.height) };
  });
  let previous = await read();
  await expect.poll(async () => {
    const current = await read();
    const still = JSON.stringify(current) === JSON.stringify(previous);
    previous = current;
    return still;
  }, { intervals: [150] }).toBe(true);
  return previous;
}

Then("記帳表單顯示分類 {string}、付款來源 {string}、付款方式 {string}、日期 {string}", async ({ world }: { world: FrontendWorld }, category: string, source: string, method: string, date: string) => {
  const form = entryForm(world.page);
  await expect(form.getByRole("radio", { name: category, exact: true })).toBeChecked();
  await expect(form.getByRole("combobox", { name: "付款來源", exact: true })).toHaveValue(source);
  await expect(form.getByRole("combobox", { name: "付款方式", exact: true })).toHaveValue(method);
  await expect(form.getByRole("button", { name: "日期", exact: true })).toHaveText(date);
});

When("{string} 按 Esc 關閉記帳表單", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  await page.keyboard.press("Escape");
});

When("{string} 在記帳表單改選分類 {string}，填商家 {string}、項目 {string}、備註 {string}", async ({ world }: { world: FrontendWorld }, userName: string, category: string, merchant: string, title: string, note: string) => {
  const page = await world.pageFor(userName);
  const form = entryForm(page);
  world.memo["entryLayout"] = await layout(page);
  await form.getByRole("radio", { name: category, exact: true }).click();
  await form.getByLabel("商家", { exact: true }).fill(merchant);
  await form.getByLabel("項目", { exact: true }).fill(title);
  await form.getByLabel("備註", { exact: true }).fill(note);
});

Then("數字鍵盤仍在打開時的位置", async ({ world }: { world: FrontendWorld }) => {
  assert.deepEqual(await layout(world.page), world.memo["entryLayout"]);
});

When("{string} 在數字鍵盤依序按 {string}", async ({ world }: { world: FrontendWorld }, userName: string, keys: string) => {
  const page = await world.pageFor(userName);
  for (const key of keys.split("、")) await keypad(page).getByRole("button", { name: key, exact: true }).click();
});

Then("金額欄位設定為不叫出系統鍵盤", async ({ world }: { world: FrontendWorld }) => {
  const amount = entryForm(world.page).getByLabel("金額（元）", { exact: true });
  await expect(amount).toBeFocused();
  await expect(amount).toHaveAttribute("inputmode", "none");
});

Given("分類與付款來源還在載入", async ({ world }: { world: FrontendWorld }) => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  world.memo["releaseSettings"] = release;
  await world.page.route(SETTINGS_PATH, async (route) => { await ready; await route.fallback(); });
  await world.page.reload();
});

When("分類與付款來源載入完成", async ({ world }: { world: FrontendWorld }) => {
  const form = entryForm(world.page);
  await expect(form.getByRole("radio")).toHaveCount(0);
  world.memo["entryLayout"] = await layout(world.page);
  (world.memo["releaseSettings"] as () => void)();
  await expect(form.getByRole("radio").first()).toBeVisible();
});

Then("記帳表單的高度與數字鍵盤的位置和載入前一樣", async ({ world }: { world: FrontendWorld }) => {
  assert.deepEqual(await layout(world.page), world.memo["entryLayout"]);
});

Given("之後的分類與付款來源都載入得很慢", async ({ world }: { world: FrontendWorld }) => {
  await world.page.route(SETTINGS_PATH, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.fallback().catch(() => { /* 測試已結束 */ });
  });
});

Then("記帳表單馬上看得到分類 {string}", async ({ world }: { world: FrontendWorld }, category: string) => {
  await expect(entryForm(world.page).getByRole("radio", { name: category, exact: true })).toBeVisible({ timeout: 2_000 });
});

Then("記帳表單沒有數字鍵盤", async ({ world }: { world: FrontendWorld }) => {
  await entryForm(world.page).waitFor({ state: "visible" });
  await expect(keypad(world.page)).toHaveCount(0);
});

Then("按 Tab 依序移到 {string}", async ({ world }: { world: FrontendWorld }, labels: string) => {
  const page = world.page;
  for (const label of labels.split("、")) {
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveAttribute("aria-label", label);
  }
});

When("{string} 在金額輸入 {string} 後按 Enter", async ({ world }: { world: FrontendWorld }, userName: string, amount: string) => {
  const page = await world.pageFor(userName);
  const field = entryForm(page).getByLabel("金額（元）", { exact: true });
  await field.fill(amount);
  await field.press("Enter");
});

Given("{string} 另外有 {int} 個支出分類，預設是最後一個", async ({ world }: { world: FrontendWorld }, userName: string, count: number) => {
  let last = "";
  for (let index = 1; index <= count; index += 1) {
    const created = await world.api<{ categoryId: string }>("POST", "/categories", { body: { name: `分類 ${index}`, kind: "expense" } }, userName);
    assert.equal(created.status, 201, `建立分類失敗（${created.status}）`);
    last = created.body.categoryId;
  }
  const settings = await world.api<{ ledgerVersion: number; defaults: { paymentMethod: string | null; paymentSource: { paymentSourceId: string } | null } }>("GET", "/settings", {}, userName);
  const { paymentMethod, paymentSource } = settings.body.defaults;
  const saved = await world.api("PUT", "/ledger/defaults", {
    body: { defaultCategoryId: last, defaultPaymentMethod: paymentMethod, defaultPaymentSourceId: paymentSource?.paymentSourceId ?? null },
    ifMatch: settings.body.ledgerVersion,
  }, userName);
  assert.equal(saved.status, 200, `設定預設分類失敗（${saved.status}）`);
});

Then(/^選到的分類完整看得到，分類(只有一排|全部都看得到)$/, async ({ world }: { world: FrontendWorld }, arrangement: string) => {
  const row = entryForm(world.page).getByRole("radiogroup", { name: "分類", exact: true });
  const read = () => row.evaluate((element) => {
    const area = element.getBoundingClientRect();
    const tiles = [...element.querySelectorAll('[role="radio"]')].map((tile) => ({ box: tile.getBoundingClientRect(), checked: tile.getAttribute("aria-checked") === "true" }));
    const inside = (box: DOMRect) => box.left >= area.left - 1 && box.right <= area.right + 1;
    return { count: tiles.length, rows: new Set(tiles.map(({ box }) => Math.round(box.top))).size, selected: tiles.some(({ box, checked }) => checked && inside(box)), all: tiles.every(({ box }) => inside(box)) };
  });
  await expect.poll(async () => (await read()).selected, { message: "選到的分類應完整看得到" }).toBe(true);
  const result = await read();
  assert.ok(result.count > 10, `分類應超過 10 個，實際 ${result.count}`);
  if (arrangement === "只有一排") assert.equal(result.rows, 1, "手機的分類應排成一排");
  else assert.ok(result.all, "電腦應列出全部分類");
});
