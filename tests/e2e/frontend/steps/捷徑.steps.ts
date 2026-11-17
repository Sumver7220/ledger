// 權威 DSL：specs/truth/features/frontend/設定/dsl.md（iPhone 捷徑）
import { expect } from "@playwright/test";
import { apiRequestAt } from "../../shared/http";
import { Given, Then, When } from "../support/fixtures";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

const INSTALL_URL = "https://www.icloud.com/shortcuts/ledger-test";

type ShortcutSetup = { installUrl: string | null; tokens: Array<{ tokenId: string; lastUsedAt: string | null }> };

const codes = (world: FrontendWorld) => (world.memo.shortcutCodes ??= {}) as Record<string, string>;

function setupCodeOf(world: FrontendWorld, userName: string) {
  const code = codes(world)[userName];
  if (!code) throw new Error(`「${userName}」還沒有產生捷徑設定碼`);
  return code;
}

/** 以設定碼（只帶金鑰，不帶 session）呼叫捷徑端點。 */
function shortcutRequest(world: FrontendWorld, userName: string, method: string, path: string, body?: unknown) {
  const code = setupCodeOf(world, userName);
  return apiRequestAt(world.baseUrl, method, path, {
    body,
    idempotencyKey: false,
    headers: { authorization: `Bearer ${code.slice(code.lastIndexOf("|") + 1)}` },
  });
}

const shortcutPanel = (world: FrontendWorld) => world.page.getByRole("region", { name: "iPhone 捷徑" });
const linkedRows = (world: FrontendWorld) => shortcutPanel(world).getByRole("list", { name: "已連結的捷徑" }).getByRole("listitem");
const currentSetup = async (world: FrontendWorld) => (await world.api<ShortcutSetup>("GET", "/shortcut-tokens")).body;

Given("{string} 已產生捷徑設定碼", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const response = await world.api<{ setupCode: string }>("POST", "/shortcut-tokens", { idempotencyKey: false }, userName);
  expect(response.status).toBe(201);
  codes(world)[userName] = response.body.setupCode;
});

type ShortcutCreated = { transaction: { transactionId: string; version: number; channel: string; createdAt: string } };

/** 記下捷徑建立的交易，之後的明細句型才找得到它，並能比對建立當下的來源與 createdAt（F06）。 */
function rememberShortcutTransaction(world: FrontendWorld, title: string, body: unknown) {
  const { transaction } = body as ShortcutCreated;
  world.transactions[title] = { id: transaction.transactionId, version: transaction.version };
  ((world.memo.createdRecords ??= {}) as Record<string, { channel: string; createdAt: string }>)[transaction.transactionId] = { channel: transaction.channel, createdAt: transaction.createdAt };
}

Given("{string} 已用捷徑記下支出 {string} {amount}", async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number) => {
  const response = await shortcutRequest(world, userName, "POST", "/shortcut/entries", { title, amount, category: "餐飲", paymentSource: "現金" });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  rememberShortcutTransaction(world, title, response.body);
});

// 總覽與查詢/dsl.md「捷徑交易來源句型」：比照捷徑檔的 Apple Pay 送出內容；今天是測試時鐘的 2026-11-25。
Given("{string} 的 Apple Pay 自動記下 {string}，金額 {string}、卡片 {string}", async ({ world }: { world: FrontendWorld }, userName: string, merchant: string, amount: string, card: string) => {
  const response = await shortcutRequest(world, userName, "POST", "/shortcut/entries", { kind: "expense", amount, merchant, card, transactionDate: "2026-11-25" });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  rememberShortcutTransaction(world, merchant, response.body);
});

When("{string} 撤銷第 {int} 組捷徑並確認", async ({ world }: { world: FrontendWorld }, userName: string, position: number) => {
  const page = await world.pageFor(userName);
  world.beforeSnapshot = await world.snapshot(userName);
  await linkedRows(world).nth(position - 1).getByRole("button", { name: /^撤銷/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "撤銷", exact: true }).click();
  await expect(dialog).toBeHidden();
  await settle(page);
});

Then("捷徑區塊顯示這次的設定碼，並說明只會顯示這一次", async ({ world }: { world: FrontendWorld }) => {
  const code = shortcutPanel(world).locator(".shortcut-setup-code");
  await expect(code).toHaveText(new RegExp(`^${world.baseUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\|lsk_[A-Za-z0-9_-]{43}$`));
  await expect(shortcutPanel(world).getByText("這組設定碼只會顯示這一次")).toBeVisible();
  const setupCode = (await code.textContent())!;
  codes(world)[world.currentUserName!] = setupCode;

  // 權威狀態：畫面上的設定碼真的能用。
  const options = await shortcutRequest(world, world.currentUserName!, "GET", "/shortcut/options");
  expect(options.status, JSON.stringify(options.body)).toBe(200);
});

Then("已連結的捷徑有 {int} 組，顯示 {string}", async ({ world }: { world: FrontendWorld }, count: number, text: string) => {
  await expect(linkedRows(world)).toHaveCount(count);
  for (let index = 0; index < count; index++) await expect(linkedRows(world).nth(index)).toContainText(text);
  expect((await currentSetup(world)).tokens).toHaveLength(count);
});

Then("已連結的捷徑沒有任何一組", async ({ world }: { world: FrontendWorld }) => {
  await expect(shortcutPanel(world).getByText("還沒有連結任何捷徑。")).toBeVisible();
  await expect(linkedRows(world)).toHaveCount(0);
  expect((await currentSetup(world)).tokens).toEqual([]);
});

Then("{string} 原本的捷徑設定碼已不能記帳", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const response = await shortcutRequest(world, userName, "POST", "/shortcut/entries", { title: "撤銷後的午餐", amount: 120 });
  expect(response.status).toBe(401);
  expect(response.body?.error?.code).toBe("SHORTCUT_TOKEN_INVALID");
  const records = await world.api<{ items: unknown[] }>("GET", "/records", { query: { q: "撤銷後的午餐" } }, userName);
  expect(records.body.items).toEqual([]);
});

Then("捷徑區塊的「加入捷徑」連到網站設定的捷徑下載連結", async ({ world }: { world: FrontendWorld }) => {
  await expect(shortcutPanel(world).getByRole("link", { name: "加入捷徑", exact: true })).toHaveAttribute("href", INSTALL_URL);
  expect((await currentSetup(world)).installUrl).toBe(INSTALL_URL);
});
