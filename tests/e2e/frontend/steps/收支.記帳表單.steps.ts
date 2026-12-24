// 權威 DSL：specs/truth/features/frontend/收支/dsl.md「金額算式與選填的項目（2026-12-24）」。
import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import type { FrontendWorld } from "../support/world";

const entryForm = (page: Page) => page.locator('[aria-label="記一筆"]');
const amountField = (page: Page) => entryForm(page).getByLabel("金額（元）", { exact: true });
type SavedTransaction = { transactionId: string; version: number; title: string; amount: number };

async function openedForm(world: FrontendWorld, userName: string) {
  const page = await world.pageFor(userName);
  await entryForm(page).waitFor({ state: "visible" });
  world.currentUserName = userName;
  return page;
}

/** 按下按鈕並等新增完成，回傳伺服器存下的交易；項目可能是表單補的，所以以回應為準。 */
async function press(world: FrontendWorld, page: Page, button: "儲存" | "存並記下一筆") {
  const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/transactions");
  await entryForm(page).getByRole("button", { name: button, exact: true }).click();
  const response = await saved;
  assert.equal(response.status(), 201, `新增失敗（${response.status()}）`);
  const body = await response.json() as SavedTransaction;
  world.transactions[body.title] = { id: body.transactionId, version: body.version };
  world.memo["savedEntry"] = body;
}

When("{string} 在記帳表單的金額打 {string}", async ({ world }: { world: FrontendWorld }, userName: string, expression: string) => {
  const page = await openedForm(world, userName);
  await amountField(page).pressSequentially(expression);
});

When("{string} 直接用鍵盤輸入 {string}", async ({ world }: { world: FrontendWorld }, userName: string, keys: string) => {
  const page = await openedForm(world, userName);
  await expect(amountField(page)).toBeFocused();
  await page.keyboard.type(keys);
});

Then("記帳表單的金額顯示 {string}，算式顯示 {string}", async ({ world }: { world: FrontendWorld }, total: string, expression: string) => {
  const form = entryForm(world.page);
  await expect(form.locator(".entry-amount-total")).toHaveText(total);
  await expect(form.locator(".entry-amount-expression")).toHaveText(expression);
});

When("{string} 在記帳表單填入支出 {string}、金額打 {string} 並儲存", async ({ world }: { world: FrontendWorld }, userName: string, title: string, expression: string) => {
  const page = await openedForm(world, userName);
  await entryForm(page).getByLabel("項目", { exact: true }).fill(title);
  await amountField(page).fill(expression);
  await press(world, page, "儲存");
});

When("{string} 在記帳表單以算式 {string} 記支出 {string} 並存並記下一筆", async ({ world }: { world: FrontendWorld }, userName: string, expression: string, title: string) => {
  const page = await openedForm(world, userName);
  await entryForm(page).getByLabel("項目", { exact: true }).fill(title);
  await amountField(page).fill(expression);
  await press(world, page, "存並記下一筆");
  await expect(entryForm(page).getByRole("status")).toContainText(`已儲存「${title}」`);
});

Then("{string} 的金額記為 {int}", async ({ world }: { world: FrontendWorld }, title: string, amount: number) => {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  const detail = await world.api<{ amount: number }>("GET", `/transactions/${transaction.id}`);
  assert.equal(detail.status, 200, `讀取「${title}」失敗（${detail.status}）`);
  assert.equal(detail.body.amount, amount, `「${title}」存下的金額不符`);
});

async function saveAmountOnly(world: FrontendWorld, userName: string, type: "支出" | "收入", amount: number, merchant?: string) {
  const page = await openedForm(world, userName);
  const form = entryForm(page);
  await form.getByRole("tab", { name: type, exact: true }).click();
  await amountField(page).fill(String(amount));
  if (merchant) await form.getByLabel("商家", { exact: true }).fill(merchant);
  await press(world, page, "儲存");
}

When("{string} 在記帳表單只填支出金額 {int} 並儲存", async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
  await saveAmountOnly(world, userName, "支出", amount);
});

When("{string} 在記帳表單只填收入金額 {int} 並儲存", async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
  await saveAmountOnly(world, userName, "收入", amount);
});

When("{string} 在記帳表單只填支出金額 {int}、商家 {string} 並儲存", async ({ world }: { world: FrontendWorld }, userName: string, amount: number, merchant: string) => {
  await saveAmountOnly(world, userName, "支出", amount, merchant);
});

Then("帳上新增一筆項目為 {string}、金額 {int} 的交易", async ({ world }: { world: FrontendWorld }, title: string, amount: number) => {
  const saved = world.memo["savedEntry"] as SavedTransaction;
  const detail = await world.api<SavedTransaction>("GET", `/transactions/${saved.transactionId}`);
  assert.equal(detail.status, 200, `讀取交易失敗（${detail.status}）`);
  assert.deepEqual({ title: detail.body.title, amount: detail.body.amount }, { title, amount });
});

When("{string} 在記帳表單輸入商家 {string}", async ({ world }: { world: FrontendWorld }, userName: string, merchant: string) => {
  const page = await openedForm(world, userName);
  await entryForm(page).getByLabel("商家", { exact: true }).fill(merchant);
});

Then("項目欄位先顯示 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  const title = entryForm(world.page).getByLabel("項目", { exact: true });
  await expect(title).toHaveValue("");
  await expect(title).toHaveAttribute("placeholder", name);
});

Given("{string} 沒有設定預設支出分類", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const settings = await world.api<{ ledgerVersion: number; defaults: { paymentMethod: string | null; paymentSource: { paymentSourceId: string } | null } }>("GET", "/settings", {}, userName);
  assert.equal(settings.status, 200, `讀取設定失敗（${settings.status}）`);
  const { paymentMethod, paymentSource } = settings.body.defaults;
  const saved = await world.api("PUT", "/ledger/defaults", {
    body: { defaultCategoryId: null, defaultPaymentMethod: paymentMethod, defaultPaymentSourceId: paymentSource?.paymentSourceId ?? null },
    ifMatch: settings.body.ledgerVersion,
  }, userName);
  assert.equal(saved.status, 200, `清掉預設分類失敗（${saved.status}）`);
});

When("{string} 在記帳表單填入支出金額 {int} 並嘗試儲存", async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
  const page = await openedForm(world, userName);
  world.beforeSnapshot = await world.snapshot(userName);
  await amountField(page).fill(String(amount));
  await entryForm(page).getByRole("button", { name: "儲存", exact: true }).click();
});

Then("分類下方提示 {string}", async ({ world }: { world: FrontendWorld }, message: string) => {
  await expect(entryForm(world.page).getByRole("alert")).toHaveText(message);
});
