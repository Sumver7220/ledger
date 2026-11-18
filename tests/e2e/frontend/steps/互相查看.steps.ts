// 權威 DSL：specs/truth/features/frontend/互相查看/dsl.md
import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { apiRequestAt } from "../../shared/http";
import { PAGE_PATHS } from "../pages";
import { Given, Then, When } from "../support/fixtures";
import { apiRequests, settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

type PartnerStatus = {
  partner: { name: string; email: string; ledgerId: string } | null;
  invite: { code: string; expiresAt: string } | null;
};

const VIEW_COOKIE = "ledger_view";
const VIEWABLE_PAGES = new Set(["總覽", "所有紀錄", "預算", "分析", "固定與分期"]);
const codes = (world: FrontendWorld) => (world.memo.partnerCodes ??= {}) as Record<string, string>;
const quotedList = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);

/** 目前操作中的頁面：最近一句本模組指定的使用者；沒有時用唯一開著的頁面。 */
function activePage(world: FrontendWorld): Page {
  const actor = world.memo.partnerActor as string | undefined;
  if (actor && world.pages[actor]) return world.pages[actor];
  const open = Object.entries(world.pages).filter(([name]) => name !== "second");
  if (open.length === 1) return open[0][1];
  return world.page;
}

async function act(world: FrontendWorld, userName: string): Promise<Page> {
  world.memo.partnerActor = userName;
  return world.pageFor(userName);
}

async function partnerStatus(world: FrontendWorld, userName: string) {
  const user = await world.user(userName);
  const response = await apiRequestAt<PartnerStatus>(world.baseUrl, "GET", "/partner", { cookie: user.cookie });
  assert.equal(response.status, 200);
  return response.body;
}

async function viewCookie(page: Page) {
  return (await page.context().cookies()).find((cookie) => cookie.name === VIEW_COOKIE)?.value;
}

function partnerSection(page: Page) {
  return page.getByRole("region", { name: "互相查看帳本" });
}

/** 主要導覽（桌機側欄或窄螢幕底部導覽）。 */
function navigation(page: Page) {
  return page.getByRole("navigation", { name: "主要導覽" });
}

async function assertNoPartnerWrites(page: Page) {
  const writes = apiRequests(page).filter((request) => request.method !== "GET" && request.url.includes("ledgerId="));
  assert.deepEqual(writes, [], `唯讀時不應送出帶 ledgerId 的寫入：${JSON.stringify(writes)}`);
}

// ── Given ──────────────────────────────────────────────

Given("{string} 已產生配對邀請碼", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const user = await world.user(userName);
  const response = await apiRequestAt<PartnerStatus>(world.baseUrl, "POST", "/partner/invite", { cookie: user.cookie, idempotencyKey: false });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  codes(world)[userName] = response.body.invite!.code;
});

Given("{string} 已輸入 {string} 的配對邀請碼", async ({ world }: { world: FrontendWorld }, userName: string, ownerName: string) => {
  const user = await world.user(userName);
  const response = await apiRequestAt(world.baseUrl, "POST", "/partner/accept", { cookie: user.cookie, body: { code: codes(world)[ownerName] }, idempotencyKey: false });
  assert.equal(response.status, 200, JSON.stringify(response.body));
});

Given("{string} 和 {string} 已互相查看帳本", async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  const a = await world.user(first);
  const b = await world.user(second);
  const invite = await apiRequestAt<PartnerStatus>(world.baseUrl, "POST", "/partner/invite", { cookie: a.cookie, idempotencyKey: false });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));
  const accepted = await apiRequestAt<PartnerStatus>(world.baseUrl, "POST", "/partner/accept", { cookie: b.cookie, body: { code: invite.body.invite!.code }, idempotencyKey: false });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  world.memo.ledgers = { ...(world.memo.ledgers as object), [first]: a.ledgerId, [second]: b.ledgerId };
});

Given("{string} 已解除互相查看", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const user = await world.user(userName);
  const response = await apiRequestAt(world.baseUrl, "DELETE", "/partner", { cookie: user.cookie });
  assert.equal(response.status, 200, JSON.stringify(response.body));
});

Given("{string} 正在查看 {string} 的 {string}", async ({ world }: { world: FrontendWorld }, userName: string, ownerName: string, pageName: string) => {
  assert.ok(VIEWABLE_PAGES.has(pageName), `「${pageName}」不是開放查看的頁面`);
  const page = await act(world, userName);
  await page.context().addCookies([{ name: VIEW_COOKIE, value: "partner", url: world.baseUrl }]);
  await page.goto(PAGE_PATHS[pageName]!);
  await expect(page.getByRole("status").filter({ hasText: `正在查看 ${ownerName} 的帳本（唯讀）` })).toBeVisible();
  await settle(page);
});

// ── When ───────────────────────────────────────────────

async function submitCode(world: FrontendWorld, userName: string, code: string) {
  const page = await act(world, userName);
  world.beforeSnapshot = await world.snapshot(userName);
  const section = partnerSection(page);
  await section.getByRole("textbox", { name: "對方的邀請碼" }).fill(code);
  const response = page.waitForResponse((res) => res.url().includes("/api/v1/partner/accept"));
  await section.getByRole("button", { name: "配對", exact: true }).click();
  await response;
  await settle(page);
}

When("{string} 在互相查看區塊輸入 {string} 的配對邀請碼並送出", async ({ world }: { world: FrontendWorld }, userName: string, ownerName: string) => {
  const code = codes(world)[ownerName];
  assert.ok(code, `「${ownerName}」還沒有配對邀請碼`);
  await submitCode(world, userName, code);
});

When("{string} 在互相查看區塊輸入邀請碼 {string} 並送出", async ({ world }: { world: FrontendWorld }, userName: string, code: string) => {
  await submitCode(world, userName, code);
});

// 「"{使用者}" 重新整理頁面」沿用 總覽與查詢/dsl.md 的句型。

When("{string} 打開 {string} 的明細", async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
  const page = await act(world, userName);
  await page.getByRole("region", { name: "紀錄清單" }).getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await settle(page);
});

// ── Then ───────────────────────────────────────────────

Then("互相查看區塊顯示配對邀請碼與到期時間 {string}", async ({ world }: { world: FrontendWorld }, time: string) => {
  const page = activePage(world);
  const section = partnerSection(page);
  const code = (await section.locator(".invite-copy-value").first().textContent())?.trim() ?? "";
  assert.match(code, /^[A-HJKMNP-Z2-9]{6}$/);
  await expect(section.getByRole("button", { name: "複製配對邀請碼" })).toBeVisible();
  await expect(section.getByText(`${time} 到期`)).toBeVisible();
  const owner = Object.entries(world.pages).find(([, candidate]) => candidate === page)?.[0];
  const status = await partnerStatus(world, owner!);
  assert.equal(status.invite?.code, code, "畫面上的邀請碼應與後端相同");
});

Then("互相查看區塊顯示正和 {string} 互相查看", async ({ world }: { world: FrontendWorld }, partnerName: string) => {
  const page = activePage(world);
  const section = partnerSection(page);
  const partner = await world.user(partnerName);
  await expect(section.getByText(partnerName, { exact: true })).toBeVisible();
  await expect(section.getByText(partner.email, { exact: false })).toBeVisible();
  await expect(section.getByRole("button", { name: "解除互相查看" })).toBeVisible();
  await expect(section.getByRole("button", { name: "產生配對邀請碼" })).toHaveCount(0);
  await expect(section.getByRole("textbox", { name: "對方的邀請碼" })).toHaveCount(0);
  const owner = Object.entries(world.pages).find(([, candidate]) => candidate === page)?.[0];
  assert.equal((await partnerStatus(world, owner!)).partner?.name, partnerName);
});

Then("互相查看區塊可以產生配對邀請碼或輸入對方的邀請碼", async ({ world }: { world: FrontendWorld }) => {
  const page = activePage(world);
  const section = partnerSection(page);
  await expect(section.getByRole("button", { name: "產生配對邀請碼" })).toBeVisible();
  await expect(section.getByRole("textbox", { name: "對方的邀請碼" })).toBeVisible();
  const owner = Object.entries(world.pages).find(([, candidate]) => candidate === page)?.[0];
  const status = await partnerStatus(world, owner!);
  assert.equal(status.partner, null);
  assert.equal(status.invite, null);
});

Then("互相查看區塊的邀請碼欄位仍是 {string}", async ({ world }: { world: FrontendWorld }, code: string) => {
  await expect(partnerSection(activePage(world)).getByRole("textbox", { name: "對方的邀請碼" })).toHaveValue(code);
});

Then("確認面板說明解除後雙方都看不到對方的帳本", async ({ world }: { world: FrontendWorld }) => {
  const page = activePage(world);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("雙方都看不到對方的帳本", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "確認解除" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "取消" })).toBeVisible();
  assert.ok(!apiRequests(page).some((request) => request.method === "DELETE" && request.url.endsWith("/api/v1/partner")), "還不應送出解除請求");
});

Then("導覽出現 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  await expect(activePage(world).getByRole("link", { name, exact: true })).toBeVisible();
});

Then("導覽沒有 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  const page = activePage(world);
  await expect(page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true }))).toHaveCount(0);
});

Then(/^導覽有 ((?:"[^"]+"、)+"[^"]+")$/, async ({ world }: { world: FrontendWorld }, list: string) => {
  const nav = navigation(activePage(world));
  for (const name of quotedList(list)) {
    const link = nav.getByRole("link", { name, exact: true });
    await expect(link).toBeVisible();
  }
});

Then(/^導覽沒有 ((?:"[^"]+"、)+"[^"]+")$/, async ({ world }: { world: FrontendWorld }, list: string) => {
  const page = activePage(world);
  for (const name of quotedList(list)) {
    await expect(page.getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true }))).toHaveCount(0);
  }
});

Then("底部導覽沒有 {string} 與 {string}", async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  const nav = navigation(activePage(world));
  await expect(nav).toBeVisible();
  for (const name of [first, second]) {
    await expect(nav.getByRole("link", { name, exact: true }).or(nav.getByRole("button", { name, exact: true }))).toHaveCount(0);
  }
});

Then("畫面上方顯示 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  const page = activePage(world);
  const banner = page.getByRole("status").filter({ hasText: text });
  await expect(banner).toBeVisible();
  await expect(banner.getByRole("button", { name: "回到我的帳本" })).toBeVisible();
});

Then("畫面上方沒有唯讀提示", async ({ world }: { world: FrontendWorld }) => {
  const page = activePage(world);
  await expect(page.getByRole("status").filter({ hasText: "（唯讀）" })).toHaveCount(0);
  await expect.poll(() => viewCookie(page)).toBeUndefined();
});

Then("本月總覽的支出為 {amount}", async ({ world }: { world: FrontendWorld }, amount: number) => {
  const page = activePage(world);
  await expect(page.getByRole("region", { name: "支出與預算" }).locator(".budget-expense-value")).toHaveText(new RegExp(`${amount.toLocaleString("en-US")}`));
  const ledgers = world.memo.ledgers as Record<string, string> | undefined;
  const owner = Object.values(world.users).find((user) => ledgers && Object.values(ledgers).includes(user.ledgerId) && world.pages[user.name] !== page);
  if (owner) {
    const overview = await apiRequestAt<{ totals: { expense: number } }>(world.baseUrl, "GET", "/overview", { cookie: owner.cookie });
    assert.equal(overview.body.totals.expense, amount, "畫面與擁有者的總覽應一致");
  }
});

Then("紀錄列表有 {string}，沒有 {string}", async ({ world }: { world: FrontendWorld }, present: string, absent: string) => {
  const list = activePage(world).getByRole("region", { name: "紀錄清單" });
  await expect(list.getByRole("link", { name: present, exact: true })).toBeVisible();
  await expect(list.getByRole("link", { name: absent, exact: true })).toHaveCount(0);
});

Then("固定與分期列出 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  await expect(activePage(world).getByRole("region", { name: "所有計畫" }).getByText(name, { exact: true })).toBeVisible();
});

Then(/^畫面沒有 ((?:"[^"]+"、?)+) 這些操作$/, async ({ world }: { world: FrontendWorld }, list: string) => {
  const page = activePage(world);
  for (const name of quotedList(list)) {
    await expect(page.getByRole("button", { name, exact: true }).or(page.getByRole("link", { name, exact: true }))).toHaveCount(0);
  }
  await assertNoPartnerWrites(page);
});

Then("畫面有 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  await expect(activePage(world).getByRole("button", { name, exact: true })).toBeVisible();
});

Then("畫面說明 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  const page = activePage(world);
  await expect(page.getByRole("status").or(page.getByRole("alert")).filter({ hasText: text })).toBeVisible();
  await expect.poll(() => viewCookie(page)).toBeUndefined();
});
