// 權威 DSL：specs/truth/features/frontend/設定/dsl.md
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { selectMantineOption } from "../support/mantine-controls";
import { apiRequestCount, settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

const panel = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
/** 分類或付款來源清單上那一列（點了打開編輯面板）。 */
const itemButton = (page: Page, name: string) => page.getByRole("button", { name: `編輯「${name}」`, exact: true });
/** 清單上叫這個名字的列數；用 CSS 找，面板開著時背後的清單也數得到。 */
const listedRows = (page: Page, name: string) => page.locator(".manage-row-main, .manage-chip").filter({ hasText: new RegExp(`^${name}(預設|・預設)?$`) });

/** 打開新增面板（還沒開才按），回傳面板裡的表單。 */
async function openAddForm(page: Page, label: string) {
  const form = page.getByRole("form", { name: label });
  if (!(await form.isVisible())) await page.getByRole("button", { name: label, exact: true }).click();
  await expect(form).toBeVisible();
  return form;
}

/** 打開某一列的編輯面板。 */
async function openItem(page: Page, name: string) {
  await itemButton(page, name).click();
  await expect(page.getByRole("dialog", { name })).toBeVisible();
}
const responded = (page: Page, method: string, path: RegExp) => page.waitForResponse((response) => response.request().method() === method && path.test(new URL(response.url()).pathname));

When('{string} 把預設支出分類選為 {string} 並儲存', async ({ world }: { world: FrontendWorld }, userName: string, category: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const form = page.getByRole("form", { name: "記帳預設值" });
  await selectMantineOption(page, form.getByLabel("支出分類", { exact: true }), category);
  const saved = responded(page, "PUT", /\/ledger\/defaults$/);
  await form.getByRole("button", { name: "儲存預設值", exact: true }).click();
  assert.equal((await saved).status(), 200, "儲存預設值應成功");
  await settle(page);
});

Then('記帳預設值的支出分類是 {string}', async ({ world }: { world: FrontendWorld }, category: string) => {
  const settings = await world.api<{ defaults?: { category?: { name?: string } | null } }>("GET", "/settings", {}, world.currentUserName!);
  assert.equal(settings.body.defaults?.category?.name, category, "預設分類不符");
  await expect(world.page.getByRole("form", { name: "記帳預設值" }).getByLabel("支出分類", { exact: true }).first()).toHaveValue(category);
});

Then('記帳表單帶入分類 {string}', async ({ world }: { world: FrontendWorld }, category: string) => {
  const page = world.page;
  await page.getByRole("button", { name: "＋ 記一筆", exact: true }).click();
  await expect(page.locator('[aria-label="記一筆"]').getByRole("radio", { name: category, exact: true })).toBeChecked();
});

When('{string} 新增支出分類 {string}', async ({ world }: { world: FrontendWorld }, userName: string, category: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const form = await openAddForm(page, "新增支出分類");
  await form.getByRole("textbox", { name: "新增支出分類" }).fill(category);
  const saved = responded(page, "POST", /\/categories$/);
  await form.getByRole("button", { name: "新增", exact: true }).click();
  assert.equal((await saved).status(), 201, "新增分類應成功");
  await settle(page);
});

Then('分類清單有 {string}', async ({ world }: { world: FrontendWorld }, category: string) => {
  await expect(listedRows(world.page, category)).toHaveCount(1);
});

Then('分類清單沒有 {string}', async ({ world }: { world: FrontendWorld }, category: string) => {
  await expect(listedRows(world.page, category)).toHaveCount(0);
});

When('{string} 把分類 {string} 改名為 {string}', async ({ world }: { world: FrontendWorld }, userName: string, category: string, next: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await openItem(page, category);
  const form = page.getByRole("form", { name: `改名「${category}」` });
  await form.getByRole("textbox", { name: "新名稱" }).fill(next);
  const saved = responded(page, "PATCH", /\/categories\/[^/]+$/);
  await form.getByRole("button", { name: "儲存", exact: true }).click();
  assert.equal((await saved).status(), 200, "改名應成功");
  await settle(page);
});

async function archive(page: Page, name: string) {
  await openItem(page, name);
  await page.getByRole("button", { name: `封存「${name}」`, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("過去的紀錄仍會顯示", { exact: false })).toBeVisible();
  const saved = page.waitForResponse((response) => ["POST", "PATCH"].includes(response.request().method()) && /\/(categories\/[^/]+\/archive|payment-sources\/[^/]+)$/.test(new URL(response.url()).pathname));
  await dialog.getByRole("button", { name: "確認封存", exact: true }).click();
  assert.equal((await saved).status(), 200, "封存應成功");
  await settle(page);
}

When('{string} 封存 {string} 並確認', async ({ world }: { world: FrontendWorld }, userName: string, name: string) => {
  world.currentUserName = userName;
  await archive(await world.pageFor(userName), name);
});

Then('已封存清單有 {string}', async ({ world }: { world: FrontendWorld }, name: string) => {
  const page = world.page;
  const list = page.locator(".settings-archived").filter({ has: page.getByRole("button", { name: /已封存 \d+ 個/ }) });
  await list.first().getByRole("button", { name: /已封存 \d+ 個/ }).click();
  await expect(page.locator(".settings-archived li").filter({ hasText: name })).toHaveCount(1);
});

When('{string} 新增付款來源 {string}，再封存它', async ({ world }: { world: FrontendWorld }, userName: string, name: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const form = await openAddForm(page, "新增付款來源");
  await form.getByRole("textbox", { name: "新增付款來源" }).fill(name);
  const saved = responded(page, "POST", /\/payment-sources$/);
  await form.getByRole("button", { name: "新增", exact: true }).click();
  assert.equal((await saved).status(), 201, "新增付款來源應成功");
  await expect(itemButton(page, name)).toHaveCount(1);
  await archive(page, name);
});

let settingsLoadsFail = false;
Given('載入設定會失敗', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName ?? "小安");
  settingsLoadsFail = true;
  await page.route((url) => url.pathname === "/api/v1/settings", (route) => (settingsLoadsFail ? route.abort() : route.fallback()));
});

Then('畫面說明目前無法載入設定，且不顯示還沒有付款來源', async ({ world }: { world: FrontendWorld }) => {
  await expect(world.page.getByText("目前無法載入設定。", { exact: false }).filter({ visible: true })).toBeVisible();
  await expect(world.page.getByText("還沒有付款來源", { exact: false })).toHaveCount(0);
});

Then('重新載入後顯示分類清單', async ({ world }: { world: FrontendWorld }) => {
  settingsLoadsFail = false;
  await world.page.getByRole("button", { name: "重新載入", exact: true }).click();
  await expect(panel(world.page, "支出分類")).toBeVisible();
});

When('{string} 清除預設付款來源並儲存', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const form = page.getByRole("form", { name: "記帳預設值" });
  const field = form.getByLabel("付款來源", { exact: true }).first();
  await field.hover();
  await form.locator(".mantine-InputClearButton-root, .mantine-CloseButton-root").last().click();
  await expect(field).toHaveValue("");
  const saved = responded(page, "PUT", /\/ledger\/defaults$/);
  await form.getByRole("button", { name: "儲存預設值", exact: true }).click();
  assert.equal((await saved).status(), 200, "儲存預設值應成功");
  await settle(page);
});

Then('重新整理後預設付款來源仍是空的', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await page.reload();
  await settle(page);
  await expect(page.getByRole("form", { name: "記帳預設值" }).getByLabel("付款來源", { exact: true }).first()).toHaveValue("");
  const settings = await world.api<{ defaults?: { paymentSource?: unknown } }>("GET", "/settings", {}, world.currentUserName!);
  assert.equal(settings.body.defaults?.paymentSource, null, "預設付款來源被補回來了");
});

When('{string} 再新增一次支出分類 {string}', async ({ world }: { world: FrontendWorld }, userName: string, category: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const form = await openAddForm(page, "新增支出分類");
  await form.getByRole("textbox", { name: "新增支出分類" }).fill(category);
  await form.getByRole("button", { name: "新增", exact: true }).click();
});

Then('表單說明已經有 {string}，分類清單只有一個 {string}', async ({ world }: { world: FrontendWorld }, shown: string, category: string) => {
  const page = world.page;
  await expect(page.getByRole("form", { name: "新增支出分類" }).getByRole("alert")).toHaveText(`已經有「${shown}」了。`);
  await expect(listedRows(page, category)).toHaveCount(1);
});

// 2026-11-07：恢復封存。
let requestCountBeforeRestore = 0;

Given(
  "{string} 的支出分類 {string} 已封存",
  async ({ world }: { world: FrontendWorld }, userName: string, categoryName: string) => {
    const settings = await world.api<{ categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean; version: number }> }>("GET", "/settings", {}, userName);
    let category = settings.body.categories?.find((item) => item.name === categoryName && item.kind === "expense" && !item.archived);
    if (!category) {
      const created = await world.api<{ categoryId: string; version: number }>("POST", "/categories", { body: { name: categoryName, kind: "expense" } }, userName);
      assert.equal(created.status, 201, `建立分類「${categoryName}」失敗（${created.status}）`);
      category = { categoryId: created.body.categoryId, name: categoryName, kind: "expense", archived: false, version: created.body.version };
    }
    const archived = await world.api("POST", `/categories/${category.categoryId}/archive`, { ifMatch: category.version }, userName);
    assert.equal(archived.status, 200, `封存分類「${categoryName}」失敗（${archived.status}）：${JSON.stringify(archived.body)}`);
  },
);

When(
  "{string} 在已封存清單恢復 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, name: string) => {
    world.currentUserName = userName;
    const page = world.page;
    const restore = page.getByRole("button", { name: `恢復「${name}」`, exact: true });
    if (!(await restore.isVisible())) {
      await page.getByRole("button", { name: /^已封存 \d+ 個$/ }).first().click();
    }
    requestCountBeforeRestore = apiRequestCount(page);
    await restore.click();
    await settle(page);
  },
);

Then(
  "已封存清單說明 {string}，且沒有送出請求",
  async ({ world }: { world: FrontendWorld }, message: string) => {
    const page = world.page;
    await expect(page.locator(".settings-archived").getByText(message, { exact: true })).toBeVisible();
    assert.equal(apiRequestCount(page), requestCountBeforeRestore, "已有同名的使用中分類時不應送出恢復請求");
  },
);

// 2026-11-08 重新走查補充（R04）：清除按鈕要有名稱，點擊範圍至少 24×24。
Then('記帳預設值的清除按鈕名稱為 {string} 與 {string}', async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  const form = world.page.getByRole("form", { name: "記帳預設值" });
  for (const name of [first, second]) {
    const button = form.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    assert.ok(box && box.width >= 24 && box.height >= 24, `「${name}」的點擊範圍應至少 24×24，實際 ${box?.width}×${box?.height}`);
  }
});

// 版本與更新內容：版本號以 package.json 為準，CHANGELOG.md 最上面一版要跟它一致。
const appVersion = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;

const overviewRow = (page: Page, label: string) => page.getByRole("link", { name: new RegExp(`^${label}`) });

Then('設定總覽的 {string} 顯示目前版本', async ({ world }: { world: FrontendWorld }, label: string) => {
  await expect(overviewRow(world.page, label)).toContainText(`版本 ${appVersion}`);
});

Then('設定總覽的 {string} 顯示 {string}', async ({ world }: { world: FrontendWorld }, label: string, summary: string) => {
  await expect(overviewRow(world.page, label)).toContainText(summary);
});

When('{string} 點選設定總覽的 {string}', async ({ world }: { world: FrontendWorld }, userName: string, label: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await overviewRow(page, label).click();
  await settle(page);
});

Then(/^設定總覽依序有 (.+) 三組$/, async ({ world }: { world: FrontendWorld }, groupsText: string) => {
  const expected = [...groupsText.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  await expect(world.page.locator(".settings-overview-group > h2")).toHaveText(expected);
});

When('{string} 在分類 {string} 底下新增子類別 {string}', async ({ world }: { world: FrontendWorld }, userName: string, parent: string, child: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await openItem(page, parent);
  const dialog = page.getByRole("dialog", { name: parent });
  await dialog.getByRole("button", { name: `在「${parent}」底下新增子類別` }).click();
  const form = dialog.getByRole("form", { name: `在「${parent}」底下新增子類別` });
  await form.getByRole("textbox", { name: "子類別名稱" }).fill(child);
  const saved = responded(page, "POST", /\/categories$/);
  await form.getByRole("button", { name: "新增", exact: true }).click();
  assert.equal((await saved).status(), 201, "新增子類別應成功");
  await expect(dialog).toBeHidden();
  await settle(page);
});

Then('更新內容最上面是目前版本', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page).toHaveURL(/\/settings\/changelog$/);
  const latest = page.locator(".changelog-release").first();
  await expect(latest.getByRole("heading", { level: 3 })).toHaveText(`版本 ${appVersion}`);
  await expect(latest).toContainText("目前版本");
});

// 調整順序：dnd-kit 的把手支援鍵盤，用空白鍵拿起、方向鍵移動、空白鍵放下，比模擬滑鼠拖曳穩定。
When('{string} 調整支出分類的順序，把 {string} 往上移 {int} 格並完成', async ({ world }: { world: FrontendWorld }, userName: string, category: string, steps: number) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.getByRole("button", { name: "調整支出分類的順序", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "調整支出分類的順序" });
  const handle = dialog.getByRole("button", { name: `拖曳調整「${category}」的位置`, exact: true });
  const row = dialog.locator(".reorder-item").filter({ has: page.getByRole("button", { name: `拖曳調整「${category}」的位置`, exact: true }) });
  // 面板剛打開時會把焦點搶到關閉鈕（不只一次），太早按空白鍵會變成關閉；等把手的焦點連續幾個畫面都沒被搶走再按。
  await expect.poll(() => handle.evaluate(async (element) => {
    (element as HTMLElement).focus();
    for (let frame = 0; frame < 5; frame += 1) await new Promise(requestAnimationFrame);
    return document.activeElement === element;
  })).toBe(true);
  await page.keyboard.press("Space");
  await expect(row).toHaveAttribute("data-dragging", "true");
  for (let index = 0; index < steps; index += 1) {
    const before = await row.boundingBox();
    await page.keyboard.press("ArrowUp");
    // 等這一格真的移上去（dnd-kit 在下一個畫面才更新位置），再按下一次或放下。
    await expect.poll(async () => (await row.boundingBox())?.y ?? 0).toBeLessThan((before?.y ?? 0) - 8);
  }
  await page.keyboard.press("Space");
  await expect(row).not.toHaveAttribute("data-dragging", "true");
  const saved = responded(page, "PUT", /\/settings\/order$/);
  await dialog.getByRole("button", { name: "完成", exact: true }).click();
  assert.equal((await saved).status(), 200, "儲存順序應成功");
  await expect(dialog).toBeHidden();
  await settle(page);
});

async function expectBefore(page: Page, first: string, second: string) {
  const group = panel(page, "支出分類");
  await expect(group.locator(".manage-list > li > .manage-row .manage-row-name").first()).toBeVisible();
  const names = (await group.locator(".manage-list > li > .manage-row .manage-row-name").allInnerTexts()).map((text) => text.replace(/預設$/, "").trim());
  const [a, b] = [names.indexOf(first), names.indexOf(second)];
  assert.ok(a >= 0 && b >= 0, `支出分類清單缺少「${first}」或「${second}」：${names.join("、")}`);
  assert.ok(a < b, `「${first}」應排在「${second}」前面，實際：${names.join("、")}`);
}

Then('支出分類清單中 {string} 排在 {string} 前面', async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  await expectBefore(world.page, first, second);
});

Then('重新整理後支出分類清單中 {string} 仍排在 {string} 前面', async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  await world.page.reload();
  await expectBefore(world.page, first, second);
});
