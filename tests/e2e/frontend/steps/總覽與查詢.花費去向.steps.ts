// 權威 DSL：specs/truth/features/frontend/總覽與查詢/dsl.md（N01 單月花費去向、精確下鑽與返回分析句型）
// 本檔只承接該 dsl.md 中 N01 的句型；畫面以可存取名稱定位，名稱即 dsl.md 約定的 UI 契約。
import assert from "node:assert/strict";
import type { DataTable } from "@cucumber/cucumber";
import { expect, type Locator, type Page } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { RecordsPage } from "../pages/records.page";
import { apiRequests, apiResponses, settle } from "../support/wait";
import { chooseMantineRadio, radioHitTarget } from "../support/mantine-controls";
import type { ApiResponse } from "../../shared/http";
import type { FrontendWorld } from "../support/world";

// 分析資料請求的精確路徑：趨勢 GET /analysis、單月 GET /analysis/month。
const ANALYSIS_DATA_PATHS = new Set(["/api/v1/analysis", "/api/v1/analysis/month"]);

const BY: Record<string, string> = { 分類: "category", 商家: "merchant", 項目: "title" };
const SORT: Record<string, string> = { 金額: "amount", 筆數: "count", 增加最多: "increase" };
const monthLabel = (month: string) => `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;
const ntdText = (amount: number) => `${amount < 0 ? "−" : ""}NT$ ${Math.abs(amount).toLocaleString("en-US")}`;
const isSpendingResponse = (url: string) => new URL(url).pathname === "/api/v1/analysis/month";

function main(page: Page): Locator {
  return page.getByRole("main");
}
function spendingRegion(page: Page): Locator {
  return main(page).getByRole("region", { name: "花在哪裡", exact: true });
}
function summaryRegion(page: Page): Locator {
  return main(page).getByRole("region", { name: "單月摘要", exact: true });
}
function comparisonRegion(page: Page): Locator {
  return main(page).getByRole("region", { name: "同期比較", exact: true });
}
/** 頂層列：花費去向列表的直接子項；分類子類別在列內另一個清單，不算頂層列。 */
function topRows(page: Page): Locator {
  return spendingRegion(page).getByRole("list", { name: "花費去向列表", exact: true }).locator(":scope > li");
}
function rowNamed(page: Page, name: string): Locator {
  return topRows(page).filter({ has: page.getByRole("link", { name: new RegExp(`^${escapeRegExp(name)}(，|$)`) }) });
}
function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function sortedParams(url: string) {
  return [...new URL(url, "http://x.invalid").searchParams].sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
}

/** 等待目前畫面的花費去向回應（GET /api/v1/analysis/month）完成且骨架消失。 */
async function waitForSpending(page: Page, month?: string) {
  await expect.poll(() => apiResponses(page).some((response) => isSpendingResponse(response.url) && response.status === 200
    && (!month || response.body?.month === month)), { message: `等待 ${month ?? "本月"} 的花費去向回應` }).toBe(true);
  await settle(page);
  await expect(main(page).getByRole("status", { name: "正在載入分析" })).toHaveCount(0);
}

function lastSpending(page: Page, month?: string) {
  const response = apiResponses(page).filter((item) => isSpendingResponse(item.url) && item.status === 200 && (!month || item.body?.month === month)).at(-1);
  assert.ok(response, `尚未取得 ${month ?? ""} 的花費去向回應`);
  return response.body;
}

async function openSpending(world: FrontendWorld, userName: string, month: string) {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.goto(`/analysis?month=${month}`);
  await waitForSpending(page, month);
  return page;
}

async function chooseRadio(page: Page, group: string, option: string) {
  const radio = main(page).getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name: option, exact: true });
  // 缺少控制項時直接指出是哪一個；點的是與 input 關聯的 label（Mantine 的 input 為 0×0 不可點）。
  await expect(main(page).getByRole("radiogroup", { name: group, exact: true }), `找不到「${group}」選項群組`).toBeVisible();
  await chooseMantineRadio(radio);
  await settle(page);
}

async function expectAnalysisUrl(page: Page, expected: string) {
  await expect.poll(() => {
    const url = new URL(page.url());
    return { path: url.pathname, params: sortedParams(page.url()) };
  }, { message: `分析頁網址應為 ${expected}` }).toEqual({ path: new URL(expected, "http://x.invalid").pathname, params: sortedParams(expected) });
}

// ── Given ──────────────────────────────────────────────────────────────

// `"{使用者}" 在 {月份}有以下分類的支出：`：每列以 POST /transactions 在該月 15 日建立一筆，項目為「{分類}支出」。
Given("{string} 在 {month}有以下分類的支出：", async ({ world }: { world: FrontendWorld }, userName: string, month: string, table: DataTable) => {
  world.currentUserName = userName;
  const settings = await world.api<{ categories: Array<{ categoryId: string; name: string; kind: string; archived: boolean }> }>("GET", "/settings", {}, userName);
  assert.equal(settings.status, 200, "讀取帳本設定失敗");
  for (const row of table.hashes()) {
    const name = row["分類"]!.trim();
    const amount = Number(row["金額"]!.trim().replaceAll(",", ""));
    let categoryId = settings.body.categories.find((item) => item.name === name && item.kind === "expense" && !item.archived)?.categoryId;
    if (!categoryId) {
      const created = await world.api<{ categoryId: string }>("POST", "/categories", { body: { name, kind: "expense" } }, userName);
      assert.equal(created.status, 201, `建立分類「${name}」失敗`);
      categoryId = created.body.categoryId;
    }
    const title = `${name}支出`;
    const response = await world.api<{ transactionId: string }>("POST", "/transactions", { body: { kind: "expense", amount, title, transactionDate: `${month}-15`, categoryId } }, userName);
    assert.equal(response.status, 201, `建立「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
    world.transactions[title] = { id: response.body.transactionId };
  }
});

// `"{使用者}" 在 {日期} 有 {筆數} 筆商家 "{商家}" 的支出 "{項目}"，每筆 {金額}`
Given("{string} 在 {date} 有 {int} 筆商家 {string} 的支出 {string}，每筆 {amount}", async ({ world }: { world: FrontendWorld }, userName: string, date: string, count: number, merchant: string, title: string, amount: number) => {
  world.currentUserName = userName;
  const settings = await world.api<{ categories: Array<{ categoryId: string; name: string; kind: string; archived: boolean }> }>("GET", "/settings", {}, userName);
  let categoryId: string | undefined = settings.body.categories.find((item) => item.name === "餐飲" && item.kind === "expense" && !item.archived)?.categoryId;
  if (!categoryId) {
    const created = await world.api<{ categoryId: string }>("POST", "/categories", { body: { name: "餐飲", kind: "expense" } }, userName);
    assert.equal(created.status, 201, "建立分類「餐飲」失敗");
    categoryId = created.body.categoryId;
  }
  for (let index = 1; index <= count; index++) {
    const itemTitle = `${title} ${index}`;
    const response: ApiResponse<{ transactionId: string }> = await world.api<{ transactionId: string }>("POST", "/transactions", { body: { kind: "expense", amount, title: itemTitle, transactionDate: date, categoryId, merchant } }, userName);
    assert.equal(response.status, 201, `建立「${itemTitle}」失敗（${response.status}）`);
    world.transactions[itemTitle] = { id: response.body.transactionId };
  }
});

// `"{使用者}" 的瀏覽器時間是 {日期}`：只改瀏覽器時鐘（台北中午），伺服器時鐘維持測試預設。
Given("{string} 的瀏覽器時間是 {date}", async ({ world }: { world: FrontendWorld }, userName: string, date: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.clock.setFixedTime(new Date(`${date}T12:00:00+08:00`));
});

// ── When：分析頁 ───────────────────────────────────────────────────────

// `"{使用者}" 開啟 {月份}的花費去向`
When("{string} 開啟 {month}的花費去向", async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
  await openSpending(world, userName, month);
});

// `"{使用者}" 以網址 "{網址}" 開啟分析頁`：原樣前往，不等待特定回應（非法參數情境不應送出請求）。
When("{string} 以網址 {string} 開啟分析頁", async ({ world }: { world: FrontendWorld }, userName: string, url: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.goto(url);
  await settle(page);
});

// `"{使用者}" 切換分析模式為 "{模式}"`
When("{string} 切換分析模式為 {string}", async ({ world }: { world: FrontendWorld }, userName: string, mode: string) => {
  const page = await world.pageFor(userName);
  await chooseRadio(page, "分析模式", mode);
});

// `"{使用者}" 在花在哪裡選擇彙總依據 "{依據}"`
When("{string} 在花在哪裡選擇彙總依據 {string}", async ({ world }: { world: FrontendWorld }, userName: string, by: string) => {
  await chooseRadio(await world.pageFor(userName), "彙總依據", by);
});

// `"{使用者}" 在花在哪裡依 "{排序}" 排序`
When("{string} 在花在哪裡依 {string} 排序", async ({ world }: { world: FrontendWorld }, userName: string, sort: string) => {
  await chooseRadio(await world.pageFor(userName), "排序", sort);
});

// `"{使用者}" 點選花費去向列 "{名稱}"`：點該列的主連結，等待所有紀錄載入。
When("{string} 點選花費去向列 {string}", async ({ world }: { world: FrontendWorld }, userName: string, name: string) => {
  const page = await world.pageFor(userName);
  const row = rowNamed(page, name);
  await expect(row).toHaveCount(1);
  await row.getByRole("link", { name: new RegExp(`^${escapeRegExp(name)}(，|$)`) }).click();
  await page.waitForURL((url) => url.pathname === "/records");
  await settle(page);
});

// `"{使用者}" 把單月去向切到上一個月`
When("{string} 把單月去向切到上一個月", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  await main(page).getByRole("button", { name: "上一個月", exact: true }).click();
  await settle(page);
});

// `"{使用者}" 開啟 {月份}的花費去向時載入失敗`：第一次 GET /analysis/month 中斷；之後的請求正常。
When("{string} 開啟 {month}的花費去向時載入失敗", async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.route((url) => url.pathname === "/api/v1/analysis/month", (route) => route.abort(), { times: 1 });
  await page.goto(`/analysis?month=${month}`);
  await settle(page);
  world.memo.failedMonth = month;
});

// `"{使用者}" 開啟 {月份}的花費去向，切到上一個月時 {月份}的回應較晚回來`
// 第一個月份的回應先被攔住；切到上一個月、等新月份顯示後才放行，驗證舊回應不覆蓋新畫面。
When("{string} 開啟 {month}的花費去向，切到上一個月時 {month}的回應較晚回來", async ({ world }: { world: FrontendWorld }, userName: string, month: string, lateMonth: string) => {
  assert.equal(month, lateMonth, "較晚回來的應是一開始開啟的月份");
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === "/api/v1/analysis/month" && url.searchParams.get("month") === month, async (route) => {
    await held;
    await route.fallback();
  }, { times: 1 });
  await page.goto(`/analysis?month=${month}`);
  const previousButton = main(page).getByRole("button", { name: "上一個月", exact: true });
  await expect(previousButton).toBeVisible();
  await expect(previousButton).toBeEnabled();
  await previousButton.click();
  const previous = new Date(`${month}-01T00:00:00Z`);
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  const previousMonth = previous.toISOString().slice(0, 7);
  try {
    await waitForSpending(page, previousMonth);
  } finally {
    release();
  }
  await expect.poll(() => apiResponses(page).some((response) => isSpendingResponse(response.url) && response.body?.month === month)).toBe(true);
  await settle(page);
  world.memo.shownMonth = previousMonth;
});

// `"{使用者}" 點選主導覽的分析`
When("{string} 點選主導覽的分析", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  await page.getByRole("complementary", { name: "桌面導覽側欄" }).getByRole("link", { name: "分析", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/analysis");
  await waitForSpending(page);
});

// `"{使用者}" 以鍵盤把彙總依據切到 "{依據}"、排序切到 "{排序}"，並展開全部`
// 只用 Tab／方向鍵／Enter：模式與排序為 radio 群組（方向鍵切換），展開為按鈕（Enter）。
When("{string} 以鍵盤把彙總依據切到 {string}、排序切到 {string}，並展開全部", async ({ world }: { world: FrontendWorld }, userName: string, by: string, sort: string) => {
  const page = await world.pageFor(userName);
  for (const [group, option] of [["彙總依據", by], ["排序", sort]] as const) {
    const radios = main(page).getByRole("radiogroup", { name: group, exact: true }).getByRole("radio");
    await main(page).getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { checked: true }).focus();
    const optionCount = await radios.count();
    for (let step = 0; step < optionCount; step++) {
      if (await main(page).getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name: option, exact: true }).isChecked()) break;
      await page.keyboard.press("ArrowRight");
    }
    await expect(main(page).getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name: option, exact: true })).toBeChecked();
  }
  const expand = spendingRegion(page).getByRole("button", { name: /^顯示全部/ });
  await expand.focus();
  await page.keyboard.press("Enter");
  await settle(page);
});

// ── When：所有紀錄 ─────────────────────────────────────────────────────

// `"{使用者}" 以網址 "{網址}" 開啟所有紀錄`
When("{string} 以網址 {string} 開啟所有紀錄", async ({ world }: { world: FrontendWorld }, userName: string, url: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.goto(url);
  await settle(page);
  await expect(page.getByRole("status", { name: "正在載入紀錄" })).toHaveCount(0);
});

// `"{使用者}" 在所有紀錄開啟 "{項目}" 的明細`
When("{string} 在所有紀錄開啟 {string} 的明細", async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
  const page = await world.pageFor(userName);
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  const link = page.locator(`main a[href^="/records/${transaction.id}?"]:visible`).first();
  await link.click();
  await page.waitForURL((url) => url.pathname === `/records/${transaction.id}`);
  await settle(page);
});

// `"{使用者}" 在所有紀錄翻到第 {頁} 頁`
When("{string} 在所有紀錄翻到第 {int} 頁", async ({ world }: { world: FrontendWorld }, userName: string, target: number) => {
  const page = await world.pageFor(userName);
  for (let current = 1; current < target; current++) {
    await page.getByRole("navigation", { name: "紀錄分頁" }).getByRole("button", { name: "下一頁", exact: true }).click();
    await settle(page);
  }
  world.memo.recordsPage = target;
});

// ── Then：分析頁 ───────────────────────────────────────────────────────

// `分析頁為單月去向，月份為 {月份}`：模式選中「單月去向」，月份切換器與回應的月份一致。
Then("分析頁為單月去向，月份為 {month}", async ({ world }: { world: FrontendWorld }, month: string) => {
  const page = world.page;
  await waitForSpending(page, month);
  await expect(main(page).getByRole("radiogroup", { name: "分析模式", exact: true }).getByRole("radio", { name: "單月去向", exact: true })).toBeChecked();
  await expect(main(page).getByRole("group", { name: "切換月份" })).toContainText(monthLabel(month));
  assert.equal(lastSpending(page).month, month, "畫面最後一次花費去向回應的月份不符");
});

// `分析模式為 "{模式}"`
Then("分析模式為 {string}", async ({ world }: { world: FrontendWorld }, mode: string) => {
  await expect(main(world.page).getByRole("radiogroup", { name: "分析模式", exact: true }).getByRole("radio", { name: mode, exact: true })).toBeChecked();
});

// `分析頁網址為 "{網址}"`：路徑與查詢參數（不計順序）相同。
Then("分析頁網址為 {string}", async ({ world }: { world: FrontendWorld }, expected: string) => {
  await expectAnalysisUrl(world.page, expected);
});

// `花在哪裡的彙總依據為 "{依據}"、排序為 "{排序}"`：選中狀態與最後一次回應的分組一致。
Then("花在哪裡的彙總依據為 {string}、排序為 {string}", async ({ world }: { world: FrontendWorld }, by: string, sort: string) => {
  const page = world.page;
  assert.ok(BY[by] && SORT[sort], `不支援的彙總依據或排序：${by}／${sort}`);
  await expect(main(page).getByRole("radiogroup", { name: "彙總依據", exact: true }).getByRole("radio", { name: by, exact: true })).toBeChecked();
  await expect(main(page).getByRole("radiogroup", { name: "排序", exact: true }).getByRole("radio", { name: sort, exact: true })).toBeChecked();
});

// `花在哪裡顯示前 {列數} 列，並有 "{按鈕}"`
Then("花在哪裡顯示前 {int} 列，並有 {string}", async ({ world }: { world: FrontendWorld }, count: number, button: string) => {
  const page = world.page;
  await expect(topRows(page)).toHaveCount(count);
  await expect(spendingRegion(page).getByRole("button", { name: button, exact: true })).toBeVisible();
  await expect(spendingRegion(page).getByRole("button", { name: button, exact: true })).toHaveAttribute("aria-expanded", "false");
});

// `花在哪裡顯示 {列數} 列`：展開後列數等於回應中的完整頂層分組數。
Then("花在哪裡顯示 {int} 列", async ({ world }: { world: FrontendWorld }, count: number) => {
  const page = world.page;
  await expect(topRows(page)).toHaveCount(count);
  const body = lastSpending(page);
  const by = new URL(page.url()).searchParams.get("by") ?? "category";
  assert.equal(body.groups[by]?.length, count, "畫面列數應等於回應的完整分組數");
});

// `花在哪裡依序列出 {名稱清單}`
Then(/^花在哪裡依序列出 (.+)$/, async ({ world }: { world: FrontendWorld }, listText: string) => {
  const page = world.page;
  const expected = [...listText.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
  assert.ok(expected.length > 0, "名稱清單不可為空");
  await expect(topRows(page)).toHaveCount(expected.length);
  const names = await topRows(page).evaluateAll((items) => items.map((item) => item.querySelector("a")?.textContent?.trim() ?? ""));
  assert.deepEqual(names.map((name) => expected.find((label) => name.startsWith(label)) ?? name), expected, "花在哪裡的列順序不符");
});

// `花費去向列 "{名稱}" 顯示 "{文字}"`
Then("花費去向列 {string} 顯示 {string}", async ({ world }: { world: FrontendWorld }, name: string, text: string) => {
  const row = rowNamed(world.page, name);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(text);
});

// `單月摘要顯示已記帳支出 {金額}`：與回應及總覽同月支出一致。
Then("單月摘要顯示已記帳支出 {amount}", async ({ world }: { world: FrontendWorld }, amount: number) => {
  const page = world.page;
  await expect(summaryRegion(page)).toContainText(ntdText(amount));
  const body = lastSpending(page);
  assert.equal(body.totals.expense, amount, "花費去向回應的整月淨額不符");
  const overview = await world.api<{ totals: { expense: number } }>("GET", "/overview", { query: { month: body.month } });
  assert.equal(overview.body.totals.expense, amount, "單月摘要應與總覽同月支出一致");
});

// `單月去向顯示 "{訊息}" 與 "{按鈕}"`
Then("單月去向顯示 {string} 與 {string}", async ({ world }: { world: FrontendWorld }, message: string, button: string) => {
  const page = world.page;
  await expect(main(page).getByText(message, { exact: true })).toBeVisible();
  await expect(main(page).getByRole("button", { name: button, exact: true })).toBeEnabled();
});

// `比較區顯示 "{文字}"`
Then("比較區顯示 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  await expect(comparisonRegion(world.page)).toContainText(text);
});

// `分析頁顯示 "月份尚未結束"，且不顯示比上月多或少的結論`（趨勢模式）
Then("分析頁顯示 {string}，且不顯示比上月多或少的結論", async ({ world }: { world: FrontendWorld }, text: string) => {
  const page = world.page;
  await expect(main(page).getByText(text, { exact: false })).toBeVisible();
  await expect(main(page).getByText(/比上月(多|少)/)).toHaveCount(0);
  const analysis = apiResponses(page).filter((response) => new URL(response.url).pathname === "/api/v1/analysis").at(-1);
  assert.ok(analysis?.body?.asOf, "趨勢回應應帶伺服器的今天 asOf");
});

// `分析頁顯示 "{訊息}" 與 {按鈕清單}，且沒有送出花費去向請求`
Then(/^分析頁顯示 "([^"]+)" 與 (.+)，且沒有送出花費去向請求$/, async ({ world }: { world: FrontendWorld }, message: string, buttonsText: string) => {
  const page = world.page;
  await expect(main(page).getByRole("alert")).toContainText(message);
  for (const [, name] of buttonsText.matchAll(/"([^"]+)"/g)) {
    await expect(main(page).getByRole("button", { name, exact: true })).toBeEnabled();
  }
  // 以「送出的請求」判斷（自頁面建立起追蹤，早於導覽），已送出但中止或未完成的請求也算；路徑精確比對。
  await settle(page);
  const sent = apiRequests(page).filter((request) => ANALYSIS_DATA_PATHS.has(new URL(request.url).pathname));
  assert.deepEqual(sent.map((request) => `${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`), [], "期間不正確時不應送出分析資料請求");
  await expect(summaryRegion(page)).toHaveCount(0);
});

// `單月去向顯示 {月份}的數字`：較晚回來的舊月份回應不覆蓋目前月份。
Then("單月去向顯示 {month}的數字", async ({ world }: { world: FrontendWorld }, month: string) => {
  const page = world.page;
  await expect(main(page).getByRole("group", { name: "切換月份" })).toContainText(monthLabel(month));
  const body = lastSpending(page, month);
  await expect(summaryRegion(page)).toContainText(ntdText(body.totals.expense));
  await expect(summaryRegion(page)).toContainText(`${Number(month.slice(5))} 月`);
});

// `重新載入後單月去向顯示 {月份}`
Then("重新載入後單月去向顯示 {month}", async ({ world }: { world: FrontendWorld }, month: string) => {
  const page = world.page;
  await main(page).getByRole("button", { name: "重新載入", exact: true }).click();
  await waitForSpending(page, month);
  await expect(summaryRegion(page)).toBeVisible();
});

// `花費分析的控制項觸控目標至少 44px`：模式、彙總依據、排序、展開與每列主連結。
Then("花費分析的控制項觸控目標至少 44px", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const targets: Array<{ name: string; target: Locator }> = [];
  for (const group of ["分析模式", "彙總依據", "排序"]) {
    const radios = await main(page).getByRole("radiogroup", { name: group, exact: true }).getByRole("radio").all();
    assert.ok(radios.length > 0, `找不到「${group}」的選項`);
    // radio 量實際可點的關聯 label（Mantine 為 for 關聯的兄弟節點），不是 0×0 的 input。
    for (const radio of radios) targets.push({ name: `${group}／${await radio.getAttribute("value") ?? ""}`, target: await radioHitTarget(radio) });
  }
  for (const button of await spendingRegion(page).getByRole("button", { name: /^(顯示全部|收合)/ }).all()) targets.push({ name: "展開／收合", target: button });
  const links = await topRows(page).getByRole("link").all();
  assert.ok(links.length > 0, "找不到花費去向列的主連結");
  for (const link of links) targets.push({ name: (await link.textContent())?.trim() ?? "連結", target: link });
  for (const { name, target } of targets) {
    const box = await target.boundingBox();
    assert.ok(box, `「${name}」沒有可量測的觸控目標`);
    assert.ok(box.height >= 44 && box.width >= 44, `「${name}」觸控目標 ${box.width}×${box.height} 小於 44px`);
  }
});

// ── Then：所有紀錄 ─────────────────────────────────────────────────────

// `所有紀錄的筆數顯示 "{文字}"`：文字與 GET /records 的 count／counts 一致。
Then("所有紀錄的筆數顯示 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  const page = world.page;
  await expect(page.locator(".records-summary:visible")).toContainText(text);
  const records = apiResponses(page).filter((response) => new URL(response.url).pathname === "/api/v1/records" && response.status === 200).at(-1);
  assert.ok(records, "尚未取得 GET /records 回應");
  const total = Number(/(\d+) 筆/.exec(text)?.[1]);
  assert.equal(records.body.count, total, "畫面總筆數應等於 count");
  const split = /消費 (\d+) 筆、退款 (\d+) 筆/.exec(text);
  if (split) assert.deepEqual([records.body.counts.expense, records.body.counts.refund], [Number(split[1]), Number(split[2])], "分項筆數應等於 counts");
});

// `所有紀錄沒有消費與退款的分項筆數`
Then("所有紀錄沒有消費與退款的分項筆數", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.locator(".records-summary:visible")).toContainText("筆");
  await expect(page.locator(".records-summary:visible")).not.toContainText("消費");
});

// `所有紀錄有返回連結 "{名稱}"，回到 "{網址}"`
Then("所有紀錄有返回連結 {string}，回到 {string}", async ({ world }: { world: FrontendWorld }, name: string, target: string) => {
  const link = main(world.page).getByRole("link", { name: `返回${name}`, exact: true });
  await expect(link).toBeVisible();
  await expect(link).toHaveText(name);
  const href = await link.getAttribute("href");
  assert.ok(href, "返回連結缺少 href");
  assert.deepEqual([new URL(href, "http://x.invalid").pathname, sortedParams(href)], [new URL(target, "http://x.invalid").pathname, sortedParams(target)], "返回分析的網址不符");
});

// `所有紀錄沒有返回分析的連結`
Then("所有紀錄沒有返回分析的連結", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.getByRole("status", { name: "正在載入紀錄" })).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: "返回花費分析", exact: true })).toHaveCount(0);
});

// `所有紀錄的網址條件如下：`：網址參數恰為表格（returnTo 以未編碼的值比對）；
// 最後一次 GET /records 帶同樣的資料條件，但不帶 returnTo。
Then("所有紀錄的網址條件如下：", async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const page = world.page;
  const expected = table.hashes().map((row) => [row["參數"]!.trim(), row["值"]!.trim()] as [string, string]).sort(([a], [b]) => a.localeCompare(b));
  await expect.poll(() => sortedParams(page.url())).toEqual(expected);
  const records = apiResponses(page).filter((response) => new URL(response.url).pathname === "/api/v1/records").at(-1);
  assert.ok(records, "尚未取得 GET /records 回應");
  const apiParams = new URL(records.url).searchParams;
  assert.equal(apiParams.has("returnTo"), false, "returnTo 不得送入 GET /records");
  for (const [key, value] of expected) {
    if (key === "returnTo" || key === "view" || (key === "month" && value === "all")) continue;
    assert.equal(apiParams.get(key), value, `GET /records 的 ${key} 不符`);
  }
});

// `所有紀錄在第 {頁} 頁，列出 "{項目}"`
Then("所有紀錄在第 {int} 頁，列出 {string}", async ({ world }: { world: FrontendWorld }, pageNumber: number, title: string) => {
  const page = world.page;
  await expect(page.getByRole("navigation", { name: "紀錄分頁" })).toContainText(`第 ${pageNumber} 頁`);
  await expect(new RecordsPage(page).filterChips.first()).toBeVisible();
  await expect(page.locator(".record-row:visible").filter({ has: page.getByRole("link", { name: title, exact: true }) })).toHaveCount(1);
});

// ── 總覽 ───────────────────────────────────────────────────────────────

function overviewSpending(page: Page): Locator {
  return main(page).getByRole("region", { name: "花在哪裡", exact: true });
}

// `"{使用者}" 開啟 {月份}的總覽，花在哪裡載入失敗`：只讓 GET /analysis/month 失敗，總覽本身正常。
When("{string} 開啟 {month}的總覽，花在哪裡載入失敗", async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.route((url) => url.pathname === "/api/v1/analysis/month", (route) => route.abort(), { times: 1 });
  await page.goto(`/overview?month=${month}`);
  await settle(page);
});

// `"{使用者}" 在總覽的花在哪裡點選 "{名稱}"`
When("{string} 在總覽的花在哪裡點選 {string}", async ({ world }: { world: FrontendWorld }, userName: string, name: string) => {
  const page = await world.pageFor(userName);
  await overviewSpending(page).getByRole("link", { name: new RegExp(`^${escapeRegExp(name)}(，|$)`) }).click();
  await page.waitForURL((url) => url.pathname === "/records");
  await settle(page);
});

// `總覽的花在哪裡依序列出：`：前三個大類的名稱、淨額與筆數；與 GET /analysis/month?groups=category 一致。
Then("總覽的花在哪裡依序列出：", async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const page = world.page;
  const rows = table.hashes();
  const items = overviewSpending(page).getByRole("listitem");
  await expect(items).toHaveCount(rows.length);
  for (const [index, row] of rows.entries()) {
    const amount = Number(row["淨額"]!.trim().replaceAll(",", ""));
    await expect(items.nth(index)).toContainText(row["名稱"]!.trim());
    // 列上數字不寫 NT$（2026-11-22）。
    await expect(items.nth(index).locator(".spending-row-figures strong")).toHaveText(`${amount < 0 ? "−" : ""}${Math.abs(amount).toLocaleString("en-US")}`);
    await expect(items.nth(index)).toContainText(`${row["筆數"]!.trim()} 筆`);
  }
  const request = apiResponses(page).filter((response) => isSpendingResponse(response.url)).at(-1);
  assert.ok(request, "總覽應另外請求花費去向");
  assert.equal(new URL(request.url).searchParams.get("groups"), "category", "總覽只應請求分類彙總");
});

// `總覽的花在哪裡顯示 "{訊息}"`
Then("總覽的花在哪裡顯示 {string}", async ({ world }: { world: FrontendWorld }, message: string) => {
  await expect(overviewSpending(world.page)).toContainText(message);
});

// `總覽的花在哪裡顯示載入失敗與 "{按鈕}"，已花仍顯示 {金額}`
Then("總覽的花在哪裡顯示載入失敗與 {string}，已花仍顯示 {amount}", async ({ world }: { world: FrontendWorld }, button: string, amount: number) => {
  const page = world.page;
  await expect(overviewSpending(page).getByRole("button", { name: button, exact: true })).toBeVisible();
  await expect(main(page).locator(".budget-expense-value")).toHaveText(amount.toLocaleString("en-US"));
  const overview = apiResponses(page).filter((response) => new URL(response.url).pathname === "/api/v1/overview" && response.status === 200).at(-1);
  assert.equal(overview?.body?.totals?.expense, amount, "總覽本身應成功且已花不變");
});

// `單月摘要顯示 "{文字}"`
Then("單月摘要顯示 {string}", async ({ world }: { world: FrontendWorld }, text: string) => {
  await expect(summaryRegion(world.page)).toContainText(text);
});

// `總覽沒有花在哪裡區塊`：所選月份沒有消費或退款事件時省略，總覽其他區塊照常。
// 必須是總覽確實取得分類彙總、且所選月份沒有任何消費或退款事件後才省略，不能因為請求失敗或未送出而消失。
Then("總覽沒有花在哪裡區塊", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect.poll(() => apiResponses(page).some((response) => new URL(response.url).pathname === "/api/v1/overview" && response.status === 200)).toBe(true);
  await expect.poll(() => apiResponses(page).some((response) => isSpendingResponse(response.url) && response.status === 200), { message: "總覽應取得 GET /analysis/month?groups=category" }).toBe(true);
  await settle(page);
  const spending = apiResponses(page).filter((response) => isSpendingResponse(response.url) && response.status === 200).at(-1)!;
  assert.equal(new URL(spending.url).searchParams.get("groups"), "category", "總覽只應請求分類彙總");
  assert.deepEqual([spending.body.totals.expenseCount, spending.body.totals.refundCount], [0, 0], "只有沒有消費與退款事件時才省略");
  await expect(overviewSpending(page)).toHaveCount(0);
});
