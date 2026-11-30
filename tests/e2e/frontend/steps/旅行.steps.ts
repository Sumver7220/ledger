// 權威 DSL：specs/truth/features/frontend/旅行/dsl.md（Arrange 句型同後端 旅行/dsl.md 的 Given）。
import assert from "node:assert/strict";
import type { DataTable } from "@cucumber/cucumber";
import { expect, type Locator, type Page } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";
import { parseAmount } from "../../shared/parse";
import { ensurePaymentSource } from "../../shared/reference-data";

type TripRef = { id: string; owner: string; companion: string };

const CATEGORY: Record<string, string> = { 餐飲: "food", 交通: "transport", 住宿: "lodging", 購物: "shopping", 門票: "tickets", 其他: "other" };
const METHOD: Record<string, string> = { 刷卡: "card", 現金: "cash", 台幣: "twd" };

const trips = (world: FrontendWorld) => (world.memo.trips ??= {}) as Record<string, TripRef>;
function tripRef(world: FrontendWorld, name: string) {
  const ref = trips(world)[name];
  assert.ok(ref, `情境中沒有旅行「${name}」`);
  return ref;
}

/** 畫面文字比對時忽略空白（NT$ 1,230 與 NT$1,230 視為相同）。 */
const squash = (text: string) => text.replace(/\s+/g, "");

/** 最近操作的那位使用者的頁面（同互相查看的做法）；只開了一頁時就是那一頁。 */
async function activePage(world: FrontendWorld): Promise<Page> {
  const actor = world.memo.partnerActor as string | undefined;
  if (actor && world.pages[actor]) return world.pages[actor];
  const open = Object.entries(world.pages).filter(([name]) => name !== "second");
  if (open.length === 1) return open[0][1];
  return world.page;
}

/** 測試時鐘的「今天」（前端 dsl.md 共通約定）；瀏覽器也固定在這一天，結清日期等預設值才一致。 */
const TEST_NOW = "2026-11-25T10:00:00+08:00";

const tripMain = (page: Page) => page.getByRole("main");
const expenseForm = (page: Page) => page.getByRole("form", { name: "旅行支出表單" });

async function expectText(scope: Locator, text: string) {
  await expect.poll(async () => squash((await scope.innerText()) ?? "")).toContain(squash(text));
}

// ── Arrange（API fixture） ──────────────────────────────

Given("{string} 建立了旅行 {string}，同行 {string}", async ({ world }: { world: FrontendWorld }, userName: string, tripName: string, companion: string) => {
  const user = await world.user(userName);
  const cashPaymentSourceId = await ensurePaymentSource(user.ledgerId, "現金");
  const response = await world.api("POST", "/trips", {
    body: { name: tripName, startDate: "2026-11-20", endDate: "2026-11-23", currency: "HKD", companion: { newName: companion }, cashPaymentSourceId },
  }, userName);
  assert.equal(response.status, 201, `建立旅行失敗：${JSON.stringify(response.body)}`);
  trips(world)[tripName] = { id: response.body.tripId, owner: userName, companion };
});

Given("{string} 邀請 {string} 加入旅行 {string}", async ({ world }: { world: FrontendWorld }, owner: string, _companion: string, tripName: string) => {
  const response = await world.api("POST", `/trips/${tripRef(world, tripName).id}/invitation`, { idempotencyKey: false }, owner);
  assert.equal(response.status, 200, `邀請失敗：${JSON.stringify(response.body)}`);
});

Given("{string} 已加入旅行 {string}", async ({ world }: { world: FrontendWorld }, userName: string, tripName: string) => {
  const ref = tripRef(world, tripName);
  const invited = await world.api("POST", `/trips/${ref.id}/invitation`, { idempotencyKey: false }, ref.owner);
  assert.equal(invited.status, 200, `邀請失敗：${JSON.stringify(invited.body)}`);
  const accepted = await world.api("POST", `/trips/${ref.id}/membership/accept`, { body: { counterparty: { newName: ref.owner } } }, userName);
  assert.equal(accepted.status, 200, `接受邀請失敗：${JSON.stringify(accepted.body)}`);
});

Given("旅行 {string} 有換匯：{date} 付台幣 {amount} 換到外幣 {amount}", async ({ world }: { world: FrontendWorld }, tripName: string, date: string, twd: number, foreign: number) => {
  const ref = tripRef(world, tripName);
  const response = await world.api("POST", `/trips/${ref.id}/exchanges`, { body: { exchangedOn: date, twdAmount: twd, foreignAmount: String(foreign) } }, ref.owner);
  assert.equal(response.status, 201, `記換匯失敗：${JSON.stringify(response.body)}`);
});

Given("旅行 {string} 已有以下支出：", async ({ world }: { world: FrontendWorld }, tripName: string, table: DataTable) => {
  const ref = tripRef(world, tripName);
  const owner = await world.user(ref.owner);
  const partyOf = (name: string) => (name === ref.owner ? "owner" : "companion");
  for (const row of table.hashes()) {
    const method = METHOD[row["付款方式"]];
    const body: Record<string, unknown> = {
      spentOn: row["日期"], title: row["項目"], tripCategory: CATEGORY[row["分類"]], method,
      payer: partyOf(row["誰付"]), split: row["怎麼分"] === "平分" ? "equal" : partyOf(row["怎麼分"].replace(/的$/, "")),
    };
    if (row["外幣"]?.trim()) body.foreignAmount = row["外幣"].replaceAll(",", "").trim();
    if (row["台幣"]?.trim()) body.twdAmount = parseAmount(row["台幣"]);
    if (body.payer === "owner" && method !== "cash") body.paymentSourceId = await ensurePaymentSource(owner.ledgerId, row["付款來源"]?.trim() || "主要信用卡");
    const response = await world.api("POST", `/trips/${ref.id}/expenses`, { body }, ref.owner);
    assert.equal(response.status, 201, `記旅行支出「${row["項目"]}」失敗：${JSON.stringify(response.body)}`);
  }
});

Given("{string} 正在旅行 {string} 的旅行頁", async ({ world }: { world: FrontendWorld }, userName: string, tripName: string) => {
  const page = await world.pageFor(userName);
  world.memo.partnerActor = userName;
  await page.clock.setFixedTime(new Date(TEST_NOW));
  await page.goto(`/trips/${tripRef(world, tripName).id}`);
  await expect(page.getByRole("heading", { level: 1, name: tripName })).toBeVisible();
  await expect(page.getByRole("region", { name: "旅行統計" })).toBeVisible();
  await settle(page);
});

// ── When ───────────────────────────────────────────────

When("{string} 在建立旅行表單填入：", async ({ world }: { world: FrontendWorld }, userName: string, table: DataTable) => {
  const page = await world.pageFor(userName);
  world.memo.partnerActor = userName;
  const form = page.getByRole("form", { name: "建立旅行" });
  await form.waitFor({ state: "visible" });
  for (const row of table.hashes()) {
    const field = row["欄位"], value = row["值"];
    if (field === "外幣") await form.getByLabel("外幣", { exact: true }).selectOption(value);
    else if (field === "同行") {
      const input = form.getByLabel("同行", { exact: true });
      await input.fill(value);
      await input.press("Escape");
    } else await form.getByLabel(field, { exact: true }).fill(value);
  }
});

/** Mantine SegmentedControl 以 aria-labelledby 指到欄位名稱；點選項的文字標籤。 */
async function chooseSegment(form: Locator, groupLabel: string, option: string) {
  await form.getByRole("radiogroup", { name: groupLabel }).getByText(option, { exact: true }).click();
}

When("{string} 在旅行支出表單選擇付款方式 {string}", async ({ world }: { world: FrontendWorld }, userName: string, method: string) => {
  const page = await world.pageFor(userName);
  const form = expenseForm(page);
  await form.waitFor({ state: "visible" });
  await chooseSegment(form, "付款方式", method);
});

When("{string} 在旅行支出表單的 {string} 填入 {string}", async ({ world }: { world: FrontendWorld }, userName: string, field: string, value: string) => {
  const page = await world.pageFor(userName);
  await expenseForm(page).getByLabel(field, { exact: true }).fill(value);
});

When("{string} 在旅行支出表單的 \"誰付\" 選擇 {string}", async ({ world }: { world: FrontendWorld }, userName: string, name: string) => {
  const page = await world.pageFor(userName);
  await chooseSegment(expenseForm(page), "誰付", name);
});

When("{string} 在旅行支出表單填入：", async ({ world }: { world: FrontendWorld }, userName: string, table: DataTable) => {
  const page = await world.pageFor(userName);
  const form = expenseForm(page);
  await form.waitFor({ state: "visible" });
  for (const row of table.hashes()) {
    const field = row["欄位"], value = row["值"];
    if (field === "分類") await form.getByRole("radiogroup", { name: "分類" }).getByRole("radio", { name: value }).click();
    else if (["付款方式", "誰付", "怎麼分"].includes(field)) await chooseSegment(form, field, value);
    else await form.getByLabel(field, { exact: true }).fill(value.replaceAll(",", ""));
  }
});

// ── Then ───────────────────────────────────────────────

Then("畫面是旅行 {string} 的旅行頁", async ({ world }: { world: FrontendWorld }, tripName: string) => {
  const page = await activePage(world);
  await expect(page.getByRole("heading", { level: 1, name: tripName })).toBeVisible();
  const known = trips(world)[tripName];
  const path = new URL(page.url()).pathname;
  assert.match(path, /^\/trips\/[0-9a-f-]{36}$/, `網址應為 /trips/{tripId}：${path}`);
  if (known) assert.equal(path, `/trips/${known.id}`);
  else {
    const id = path.split("/")[2];
    trips(world)[tripName] = { id, owner: world.currentUserName ?? "", companion: "" };
  }
});

Then("畫面是旅行 {string} 的旅行頁，並開啟 {string} 的修改表單", async ({ world }: { world: FrontendWorld }, tripName: string, title: string) => {
  const page = await activePage(world);
  await expect(page.getByRole("heading", { level: 1, name: tripName })).toBeVisible();
  assert.match(new URL(page.url()).pathname, new RegExp(`^/trips/${tripRef(world, tripName).id}$`));
  const form = expenseForm(page);
  await expect(form).toBeVisible();
  await expect(form.getByLabel("項目", { exact: true })).toHaveValue(title);
});

Then("旅行頁顯示 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  await expectText(tripMain(await activePage(world)), text);
});

Then("旅行頁沒有 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  const main = tripMain(await activePage(world));
  await expect(main.getByRole("button", { name, exact: true }).or(main.getByRole("link", { name, exact: true }))).toHaveCount(0);
});

Then("旅行頁有 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  const main = tripMain(await activePage(world));
  await expect(main.getByRole("button", { name, exact: true }).or(main.getByRole("link", { name, exact: true })).first()).toBeVisible();
});

Then("旅行支出表單有欄位 {string}、{string}", async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  const form = expenseForm(await activePage(world));
  for (const field of [first, second]) await expect(form.getByLabel(field, { exact: true })).toBeVisible();
  const amountFields = ["外幣金額（HKD）", "帳單台幣", "台幣金額"].filter((field) => field !== first && field !== second);
  for (const field of amountFields) await expect(form.getByLabel(field, { exact: true })).toHaveCount(0);
});

Then("旅行支出表單顯示 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  await expectText(expenseForm(await activePage(world)), text);
});

Then("旅行支出表單有按鈕 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  await expect(expenseForm(await activePage(world)).getByRole("button", { name, exact: true })).toBeVisible();
});

Then("旅行支出表單的 \"付款來源\" 選項有 {string}，沒有 {string}", async ({ world }: { world: FrontendWorld }, present: string, absent: string) => {
  const select = expenseForm(await activePage(world)).getByLabel("付款來源", { exact: true });
  await expect(select.locator("option", { hasText: present })).toHaveCount(1);
  await expect(select.locator("option", { hasText: absent })).toHaveCount(0);
});

Then("旅行支出表單的 {string} 固定為 {string}", async ({ world }: { world: FrontendWorld }, field: string, value: string) => {
  const form = expenseForm(await activePage(world));
  const fixed = form.locator('[data-fixed="true"]');
  await expect(fixed).toBeVisible();
  await expect(fixed.getByText(value, { exact: true })).toBeVisible();
  await expect(form.getByText(field, { exact: true })).toBeVisible();
  // 固定時沒有可以切換的選項。
  await expect(form.getByRole("radiogroup", { name: field })).toHaveCount(0);
});

Then("旅行頁的統計顯示：", async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const page = await activePage(world);
  // 統計列與結算票根都在主內容裡。
  const stats = page.getByRole("main");
  for (const row of table.hashes()) {
    const item = row["項目"], value = row["值"];
    const cell = stats.locator(`[data-stat="${item}"]`);
    await expect(cell).toBeVisible();
    if (item === "結算") await expect.poll(async () => squash(await cell.getAttribute("data-text") ?? "")).toBe(squash(value));
    else await expect.poll(async () => squash(await cell.innerText())).toContain(squash(value));
  }
  // 再讀確認：API 的 summary 與畫面同值。
  const response = await world.api("GET", new URL(page.url()).pathname);
  assert.equal(response.status, 200);
  const total = table.hashes().find((row) => row["項目"] === "總花費");
  if (total) assert.equal(response.body.summary.totals.twd, parseAmount(total["值"].replace(/[^\d,]/g, "")));
});

Then("旅行頁的支出清單第一列是 {string}，顯示 {string}", async ({ world }: { world: FrontendWorld }, title: string, summary: string) => {
  const page = await activePage(world);
  const first = page.getByRole("region", { name: "支出" }).locator("li[data-expense]").first();
  await expect(first).toHaveAttribute("data-expense", title);
  // 摘要各段（外幣 · 台幣 · 怎麼分）都出現在該列；台幣金額另放在右側。
  for (const part of summary.split("·")) await expectText(first, part);
});

Then("明細顯示 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  await expectText((await activePage(world)).getByRole("region", { name: "交易明細" }), text);
});

Then("明細沒有 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  await expect((await activePage(world)).getByRole("region", { name: "交易明細" }).getByRole("button", { name, exact: true })).toHaveCount(0);
});

Then("邀請面板說明 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  await expectText((await activePage(world)).getByRole("dialog"), text);
});

Then("邀請面板的往來對象預設為新對象 {string}", async ({ world }: { world: FrontendWorld }, name: string) => {
  const dialog = (await activePage(world)).getByRole("dialog");
  await expect(dialog.getByLabel(/在你的帳本裡/)).toHaveValue(name);
  await expect(dialog.getByText("會記到現有的", { exact: false })).toHaveCount(0);
});

Then("確認面板說明 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  await expectText((await activePage(world)).getByRole("dialog"), text);
});

async function openMapping(page: Page) {
  await page.getByRole("button", { name: "更多旅行操作" }).click();
  await page.getByRole("menuitem", { name: "我的分類對應" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("group", { name: "記到你的哪個分類" }).waitFor({ state: "visible" });
  return dialog;
}

When("{string} 把旅行分類 {string} 對應到 {string} › {string}", async ({ world }: { world: FrontendWorld }, userName: string, tripCategory: string, group: string, child: string) => {
  const page = await world.pageFor(userName);
  world.memo.partnerActor = userName;
  const dialog = await openMapping(page);
  await dialog.getByLabel(`${tripCategory}對應的大類`, { exact: true }).selectOption({ label: group });
  await dialog.getByLabel(`${tripCategory}對應的子類別`, { exact: true }).selectOption({ label: child });
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/category-mapping"));
  await dialog.getByRole("button", { name: "儲存", exact: true }).click();
  assert.equal((await saved).status(), 200);
  await expect(dialog).toBeHidden();
});

Then("{string} 的旅行分類 {string} 對應到 {string} › {string}", async ({ world }: { world: FrontendWorld }, userName: string, tripCategory: string, group: string, child: string) => {
  const page = await world.pageFor(userName);
  const dialog = await openMapping(page);
  await expect(dialog.getByLabel(`${tripCategory}對應的大類`, { exact: true }).locator("option:checked")).toHaveText(group);
  await expect(dialog.getByLabel(`${tripCategory}對應的子類別`, { exact: true }).locator("option:checked")).toHaveText(child);
  const path = new URL(page.url()).pathname;
  const trip = await world.api<{ myCategoryMapping: { tripCategory: string; category: { name: string; parentName?: string | null } }[] }>("GET", path, {}, userName);
  const code = CATEGORY[tripCategory];
  const mapped = trip.body.myCategoryMapping.find((item) => item.tripCategory === code);
  assert.deepEqual({ name: mapped?.category.name, parentName: mapped?.category.parentName ?? null }, { name: child, parentName: group });
});
