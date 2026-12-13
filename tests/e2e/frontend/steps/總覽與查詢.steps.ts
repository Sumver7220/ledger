// 權威 DSL：specs/truth/features/frontend/總覽與查詢/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import type { DataTable } from "@cucumber/cucumber";
import { testEndpointAt } from "../../shared/http";
import { expect, type Locator, type Page } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import { PAGE_PATHS } from "../pages";
import { OverviewPage } from "../pages/overview.page";
import { RecordsPage } from "../pages/records.page";
import { apiResponses, settle } from "../support/wait";
import type { FrontendWorld, Viewport } from "../support/world";
import { chooseMantineRadio } from "../support/mantine-controls";

async function chooseMonth(page: Page, controlLabel: string, month: string) {
  const control = page.getByRole("button", { name: controlLabel, exact: true });
  await control.click();
  const calendar = page.locator("[data-calendar]").last();
  await expect(calendar).toBeVisible();

  const targetYear = Number(month.slice(0, 4));
  const yearControl = calendar.getByText(/^\d{4}年$/, { exact: true });
  for (let attempt = 0; attempt < 160; attempt++) {
    const displayedYear = Number((await yearControl.textContent())?.slice(0, 4));
    if (displayedYear === targetYear) break;
    await calendar.getByRole("button", { name: displayedYear < targetYear ? "下一年" : "上一年", exact: true }).click();
  }

  const targetMonth = Number(month.slice(5));
  await calendar.getByRole("button", { name: `${targetMonth}月`, exact: true }).click();
  await expect(control).toHaveText(`${targetYear} 年 ${targetMonth} 月`);
}

// T459 `畫面進入所有紀錄，已套用條件 "{條件}"`
// 檢查導覽網址、畫面條件標籤、GET /records 篩選參數及總覽提供的 drillDowns。
Then(
  '畫面進入所有紀錄，已套用條件 {string}',
  async ({ world }: { world: FrontendWorld }, conditionsText: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const expectedConditions = conditionsText.split('、').map((condition) => condition.trim()).filter(Boolean);
    assert.ok(expectedConditions.length > 0, '至少需要一項已套用條件');
    // 共用點擊步驟只等 API 安靜，不等客戶端導覽提交；讀網址前先等到達所有紀錄（逾時即失敗）。
    await page.waitForURL((target) => target.pathname === PAGE_PATHS['所有紀錄']).catch(() => undefined);
    const url = new URL(page.url());
    assert.equal(url.pathname, PAGE_PATHS['所有紀錄'], `目前網址應為所有紀錄：${url.pathname}`);

    const recordsPage = new RecordsPage(page);
    for (const condition of expectedConditions) {
      await expect(recordsPage.filterChips.getByText(condition, { exact: true })).toBeVisible();
    }
    const appliedLabels = await recordsPage.filterChipLabels();
    assert.deepEqual(appliedLabels.sort(), [...expectedConditions].sort(),
      '畫面條件標籤應恰為 DSL 指定條件');

    const recordsResponses = () => apiResponses(page).filter((response) => {
      const responseUrl = new URL(response.url);
      return response.method === 'GET' && responseUrl.pathname === '/api/v1/records';
    });
    // 條件標籤由網址即可畫出，GET /records 回應可能稍晚才記錄；等到觀察到為止（逾時即由下方斷言失敗）。
    await expect.poll(() => recordsResponses().length).toBeGreaterThan(0).catch(() => undefined);
    const observed = recordsResponses().at(-1);
    assert.ok(observed, '尚未觀察到頁面 API 回應');
    const apiUrl = new URL(observed.url);
    assert.equal(observed.method, 'GET', '列表查詢應使用 GET');
    assert.equal(apiUrl.pathname, '/api/v1/records', `最後一筆頁面 API 應為 GET /records，實際為 ${apiUrl.pathname}`);

    const expectedMonthLabel = expectedConditions.find((condition) => /^\d{4} 年 \d{1,2} 月$/.test(condition));
    const expectedMonthMatch = expectedMonthLabel?.match(/^(\d{4}) 年 (\d{1,2}) 月$/);
    if (expectedMonthMatch) {
      const expectedMonth = `${expectedMonthMatch[1]}-${String(Number(expectedMonthMatch[2])).padStart(2, '0')}`;
      assert.equal(url.searchParams.get('month'), expectedMonth, '所有紀錄網址月份條件不符');
      assert.equal(apiUrl.searchParams.get('month'), expectedMonth, 'GET /records 月份參數不符');
      const overview = await world.api<{
        drillDowns?: { expense?: { month?: string; recordType?: string }; income?: { month?: string; recordType?: string } };
      }>('GET', '/overview', { query: { month: expectedMonth } });
      assert.equal(overview.status, 200, `讀取 ${expectedMonth} 總覽 drillDowns 失敗`);
      assert.equal(overview.body.drillDowns?.expense?.month, expectedMonth, 'GET /overview drillDowns.expense.month 不符');
      assert.equal(overview.body.drillDowns?.income?.month, expectedMonth, 'GET /overview drillDowns.income.month 不符');
    }
    if (expectedConditions.includes('支出') || expectedConditions.includes('收入')) {
      const expectedKind = expectedConditions.includes('支出') ? 'expense' : 'income';
      assert.equal(url.searchParams.get('recordType'), expectedKind, '所有紀錄網址類型條件不符');
      assert.equal(apiUrl.searchParams.get('recordType'), expectedKind, 'GET /records recordType 參數不符');
      const month = apiUrl.searchParams.get('month');
      assert.ok(month, 'GET /records 缺少月份參數');
      const overview = await world.api<{
        drillDowns?: { expense?: { month?: string; recordType?: string }; income?: { month?: string; recordType?: string } };
      }>('GET', '/overview', { query: { month } });
      assert.equal(overview.status, 200, `讀取 ${month} 總覽 drillDowns 失敗`);
      assert.equal(overview.body.drillDowns?.[expectedKind]?.recordType, expectedKind,
        `GET /overview drillDowns.${expectedKind}.recordType 不符`);
    }
  },
);

// T022 `畫面顯示 {月份}的月曆，從週日開始`
// 檢視切換為月曆、網址帶 view=calendar 與該月份；月曆群組標示該月，星期列第一欄為「日」，
// 第一個日期格為該月 1 日且前面只有上月補位格；權威狀態為頁面最後一次 GET /records 帶該 month、days 不為 null。
Then(
  '畫面顯示 {month}的月曆，從週日開始',
  async ({ world }: { world: FrontendWorld }, month: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);
    const calendar = recordsPage.calendar(month);
    await expect(calendar).toBeVisible();
    await expect(recordsPage.viewToggle('月曆')).toBeChecked();
    await expect(recordsPage.viewToggle('列表')).not.toBeChecked();

    const pageUrl = new URL(page.url());
    assert.equal(pageUrl.pathname, PAGE_PATHS['所有紀錄'], `應在所有紀錄頁：${page.url()}`);
    assert.equal(pageUrl.searchParams.get('view'), 'calendar', `網址應含 view=calendar：${page.url()}`);
    assert.equal(pageUrl.searchParams.get('month'), month, `網址月份應為 ${month}：${page.url()}`);

    // 星期列 aria-hidden，以 DOM 讀取月曆群組內七欄星期標題。
    const weekdayRows = await calendar.locator('[aria-hidden="true"]').evaluateAll((rows) =>
      rows.map((row) => Array.from(row.children).map((cell) => (cell.textContent ?? '').trim())));
    const weekdayRow = weekdayRows.find((cells) => cells.length === 7 && cells.every((cell) => /^[日一二三四五六]$/.test(cell)));
    assert.ok(weekdayRow, `月曆內找不到星期列：${JSON.stringify(weekdayRows)}`);
    assert.deepEqual(weekdayRow, ['日', '一', '二', '三', '四', '五', '六'], '星期列應從週日開始');

    const [year, monthNumber] = month.split('-').map(Number) as [number, number];
    const firstDay = calendar.getByRole('button', { name: new RegExp(`^${monthNumber}月\\d{1,2}日，`) }).first();
    await expect(firstDay).toHaveAccessibleName(new RegExp(`^${monthNumber}月1日，`));
    const secondDay = calendar.getByRole('button', { name: new RegExp(`^${monthNumber}月2日，`) });
    await expect(secondDay).toHaveCount(1);

    // 從 1 日按鈕往上找到同時包含 2 日的日期格容器，取 1 日格之前的兄弟格當補位格。
    const secondHandle = await secondDay.elementHandle();
    const leadingFillers = await firstDay.evaluate((button, second) => {
      let cell: Element = button;
      while (cell.parentElement && !cell.parentElement.contains(second as Node)) cell = cell.parentElement;
      const grid = cell.parentElement;
      if (!grid) return null;
      const cells = Array.from(grid.children);
      return cells.slice(0, cells.indexOf(cell)).map((filler) => ({
        text: (filler.textContent ?? '').trim(),
        hasButton: filler.matches('button:not([disabled])') || Boolean(filler.querySelector('button:not([disabled])')),
      }));
    }, secondHandle);
    assert.ok(leadingFillers, '找不到月曆日期格容器');
    const leadingCount = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
    const previousMonthLastDay = new Date(Date.UTC(year, monthNumber - 1, 0)).getUTCDate();
    const expectedFillers = Array.from({ length: leadingCount }, (_, index) => String(previousMonthLastDay - leadingCount + 1 + index));
    assert.deepEqual(leadingFillers.map((filler) => filler.text), expectedFillers,
      `1 日前面應只有上月補位格 ${JSON.stringify(expectedFillers)}`);
    assert.ok(leadingFillers.every((filler) => !filler.hasButton), '上月補位格不可點');

    const observed = apiResponses(page).filter((response) =>
      response.method === 'GET' && new URL(response.url).pathname === '/api/v1/records').at(-1);
    assert.ok(observed, '尚未觀察到頁面送出 GET /records');
    assert.equal(observed.status, 200, `最後一次 GET /records 失敗（${observed.status}）`);
    assert.equal(new URL(observed.url).searchParams.get('month'), month, '最後一次 GET /records 的 month 參數不符');
    const days = (observed.body as { days?: unknown } | undefined)?.days;
    assert.ok(Array.isArray(days), `最後一次 GET /records 的 days 應不為 null：${JSON.stringify(days)}`);
  },
);

// T026 `{日期} 的日期格以收入色顯示 "{文字}"`
// 該日期格的支出行文字一致，且計算後顏色等於收入色（--color-income），不是支出色（--color-expense）；
// 權威狀態為頁面最後一次 GET /records 的 days 該日 expense < 0。
// 格內由上而下為日期、支出、收入（ui-plan）；expense ≠ 0 時支出行就是日期之後的第一行金額。
Then(
  '{date} 的日期格以收入色顯示 {string}',
  async ({ world }: { world: FrontendWorld }, date: string, text: string) => {
    assert.ok(text.startsWith('+'), `以收入色顯示的文字必須以「+」開頭：${text}`);
    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);
    const cell = recordsPage.dayCell(date);
    await expect(cell).toHaveCount(1);
    await expect(cell).toBeVisible();
    const dayNumber = Number(date.slice(8));

    const readCell = () => cell.evaluate((button, day) => {
      const textOf = (element: Element) => (element.textContent ?? '').trim();
      const leaves = Array.from(button.querySelectorAll('*')).filter((element) =>
        element.children.length === 0 && textOf(element) !== '' && element.getClientRects().length > 0);
      const dateIndex = leaves.findIndex((element) => Number(textOf(element)) === day);
      const resolve = (token: string) => {
        const defined = getComputedStyle(document.documentElement).getPropertyValue(token).trim() !== '';
        const probe = document.createElement('span');
        probe.style.color = `var(${token})`;
        button.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return defined ? color : null;
      };
      return {
        dateFound: dateIndex >= 0,
        amounts: dateIndex < 0 ? [] : leaves.slice(dateIndex + 1).map((element) => ({
          text: textOf(element),
          color: getComputedStyle(element).color,
        })),
        incomeColor: resolve('--color-income'),
        expenseColor: resolve('--color-expense'),
      };
    }, dayNumber);

    await expect.poll(async () => (await readCell()).amounts[0]?.text,
      { message: `${date} 的日期格支出行應顯示「${text}」` }).toBe(text);
    const observedCell = await readCell();
    assert.ok(observedCell.dateFound, `${date} 的日期格內找不到日期「${dayNumber}」`);
    const expenseLine = observedCell.amounts[0]!;
    assert.ok(observedCell.incomeColor, '頁面未定義收入色 --color-income');
    assert.ok(observedCell.expenseColor, '頁面未定義支出色 --color-expense');
    assert.equal(expenseLine.color, observedCell.incomeColor,
      `${date} 的日期格「${text}」顏色應為收入色 ${observedCell.incomeColor}，實際為 ${expenseLine.color}`);
    assert.notEqual(expenseLine.color, observedCell.expenseColor,
      `${date} 的日期格「${text}」不應為支出色 ${observedCell.expenseColor}`);

    const observed = apiResponses(page).filter((response) =>
      response.method === 'GET' && new URL(response.url).pathname === '/api/v1/records').at(-1);
    assert.ok(observed, '尚未觀察到頁面送出 GET /records');
    assert.equal(observed.status, 200, `最後一次 GET /records 失敗（${observed.status}）`);
    const days = (observed.body as { days?: Array<{ date?: string; expense?: number; income?: number }> | null } | undefined)?.days;
    assert.ok(Array.isArray(days), `最後一次 GET /records 的 days 應不為 null：${JSON.stringify(days)}`);
    const dayTotals = days.find((entry) => entry.date === date);
    assert.ok(dayTotals, `GET /records 的 days 缺少 ${date}`);
    assert.ok(typeof dayTotals.expense === 'number' && dayTotals.expense < 0,
      `GET /records 的 days ${date} expense 應小於 0，實際為 ${dayTotals.expense}`);
  },
);

// T027 `{日期} 的日期格可存取名稱為 "{名稱}"`
// 以月曆內可存取名稱以「{月}月{日}日」開頭的日期按鈕定位，必查該按鈕的 accessible name 與指定名稱完全相同。
Then(
  '{date} 的日期格可存取名稱為 {string}',
  async ({ world }: { world: FrontendWorld }, date: string, expectedName: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);
    const [, monthNumber, day] = date.split('-').map(Number);
    // 「11月5日」之後不可再接數字，避免 11月5日 誤配到 11月15日、11月25日。
    const cell = recordsPage.anyCalendar.getByRole('button', { name: new RegExp(`^${monthNumber}月${day}日(?!\\d)`) });
    await expect(cell, `月曆上應恰有一個 ${date} 的日期格`).toHaveCount(1);
    await expect(cell).toHaveAccessibleName(expectedName);
  },
);

// T025 `{日期} 的日期格收入顯示 "{文字}"`
// 必查該日期格的收入行文字一致且未被截斷（scrollWidth 不超過 clientWidth）；
// 權威狀態為頁面最後一次 GET /records 的 days 該日 income，依「k」規則格式化後加「+」等於文字。
// 格內行序依 ui-plan：日期、支出行（days.expense ≠ 0 才有）、收入行（days.income > 0 才有），收入行為最後一行。
Then(
  '{date} 的日期格收入顯示 {string}',
  async ({ world }: { world: FrontendWorld }, date: string, expectedText: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);
    await settle(page);
    const cell = recordsPage.dayCell(date);
    await expect(cell, `月曆上應恰有一個 ${date} 的日期格`).toHaveCount(1);
    await expect(cell).toBeVisible();

    const observed = apiResponses(page).filter((response) =>
      response.method === 'GET' && new URL(response.url).pathname === '/api/v1/records').at(-1);
    assert.ok(observed, '尚未觀察到頁面送出 GET /records');
    assert.equal(observed.status, 200, `最後一次 GET /records 失敗（${observed.status}）`);
    assert.equal(new URL(observed.url).searchParams.get('month'), date.slice(0, 7),
      `頁面最後一次 GET /records 應帶 ${date.slice(0, 7)} 的 month`);
    const days = (observed.body as { days?: Array<{ date?: string; expense?: number; income?: number }> | null } | undefined)?.days;
    assert.ok(Array.isArray(days), `最後一次 GET /records 的 days 應不為 null：${JSON.stringify(days)}`);
    const daily = days.find((item) => item.date === date);
    assert.ok(daily, `GET /records 的 days 缺少 ${date}`);
    const income = daily.income ?? 0;
    const expense = daily.expense ?? 0;
    assert.ok(income > 0, `${date} 的 days.income 應大於 0，實際為 ${income}`);
    assert.equal(`+${calendarCellAmount(income)}`, expectedText,
      `${date} 的 days.income ${income} 依「k」規則格式化後加「+」應為「${expectedText}」`);

    // 取日期格內有文字的末端元素：第一個是日期，其餘依序為金額行。
    const lines = await cell.evaluate((button) =>
      Array.from(button.querySelectorAll('*'))
        .filter((element) => element.children.length === 0 && (element.textContent ?? '').trim() !== '')
        .map((element) => ({
          text: (element.textContent ?? '').trim(),
          scrollWidth: (element as HTMLElement).scrollWidth,
          clientWidth: (element as HTMLElement).clientWidth,
        })));
    const amountLines = lines.slice(1);
    const expectedLineCount = (expense !== 0 ? 1 : 0) + 1;
    assert.equal(amountLines.length, expectedLineCount,
      `${date} 日期格應有 ${expectedLineCount} 行金額，實際為 ${JSON.stringify(lines.map((line) => line.text))}`);
    const incomeLine = amountLines.at(-1)!;
    assert.equal(incomeLine.text, expectedText, `${date} 日期格收入行文字不符`);
    assert.ok(incomeLine.scrollWidth <= incomeLine.clientWidth,
      `${date} 日期格收入行被截斷（scrollWidth ${incomeLine.scrollWidth} > clientWidth ${incomeLine.clientWidth}）`);
  },
);

// 月曆日期格金額的「k」規則（spec FR-008）：一萬以下直接以千分位顯示，一萬以上以千為單位取整數寫成 k，一百萬以上取一位小數寫成 M。
function calendarCellAmount(value: number): string {
  const absolute = Math.abs(value);
  if (absolute < 10_000) return new Intl.NumberFormat('zh-TW').format(absolute);
  const thousands = Math.round(absolute / 1_000);
  return thousands < 1_000 ? `${thousands}k` : `${Math.round(absolute / 100_000) / 10}M`;
}

// T028 `月份選單沒有 "全部月份"，月份標籤沒有移除鈕`
// 必查已開啟的月份選單（以月份按鈕命名的 dialog）不含「全部月份」選項，條件標籤中的月份標籤沒有移除鈕；
// 不該發生：檢視離開月曆，或網址的 month 被改掉（仍為月曆所示月份，月份切換器與最後一次 GET /records 同一個月）。
Then(
  '月份選單沒有 "全部月份"，月份標籤沒有移除鈕',
  async ({ world }: { world: FrontendWorld }) => {
    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);

    const monthMenu = page.getByRole('dialog', { name: '月份', exact: true });
    await expect(monthMenu, '月份選單應為開啟狀態').toBeVisible();
    await expect(monthMenu.getByRole('button', { name: '全部月份' }), '月份選單不應有「全部月份」選項').toHaveCount(0);
    await expect(monthMenu.getByText('全部月份'), '月份選單不應出現「全部月份」').toHaveCount(0);

    const pageUrl = new URL(page.url());
    const month = pageUrl.searchParams.get('month') ?? '';
    assert.equal(pageUrl.pathname, PAGE_PATHS['所有紀錄'], `應仍在所有紀錄頁：${page.url()}`);
    assert.equal(pageUrl.searchParams.get('view'), 'calendar', `檢視應仍為月曆（view=calendar）：${page.url()}`);
    assert.match(month, /^\d{4}-\d{2}$/, `網址的 month 應仍為單一月份：${page.url()}`);
    const monthLabel = `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;

    await expect(recordsPage.viewToggle('月曆')).toBeChecked();
    await expect(recordsPage.calendar(month), `月曆應仍顯示網址的月份 ${monthLabel}`).toBeVisible();
    await expect(page.getByRole('group', { name: '切換月份', exact: true }).getByRole('button', { name: '月份', exact: true }))
      .toHaveText(monthLabel);

    const monthChip = recordsPage.filterChips.filter({ hasText: monthLabel });
    await expect(monthChip, `條件標籤應有月份標籤「${monthLabel}」`).toHaveCount(1);
    await expect(monthChip.getByRole('button'), `月份標籤「${monthLabel}」不應有移除鈕`).toHaveCount(0);

    // 不該發生：進入月曆後任何一次 GET /records 的 month 被改掉（含畫面一起更新的情況）。
    const recordRequests = apiResponses(page).filter((response) =>
      response.method === 'GET' && new URL(response.url).pathname === '/api/v1/records');
    assert.ok(recordRequests.length > 0, '尚未觀察到頁面送出 GET /records');
    const months = recordRequests.map((response) => new URL(response.url).searchParams.get('month'));
    assert.ok(months.every((value) => value === month),
      `月曆頁的每次 GET /records 都應為 ${month}，實際為 ${JSON.stringify(months)}`);
  },
);

// T463 `畫面顯示 "{訊息}" 與 "{按鈕}"`
// 確認無結果狀態顯示指定訊息，且清除條件按鈕可操作。
Then(
  '畫面顯示 {string} 與 {string}',
  async ({ world }: { world: FrontendWorld }, message: string, buttonName: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.getByText(message, { exact: true })).toBeVisible();

    const button = page.getByRole('button', { name: buttonName, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await button.click({ trial: true });
  },
);

// T464 `條件標籤顯示 {標籤清單}，且每個標籤都可移除`
// 驗證所有紀錄頁只呈現指定條件，且每個條件標籤都有可操作的移除按鈕。
Then(
  /^條件標籤顯示 (.+)，且每個標籤都可移除$/,
  async ({ world }: { world: FrontendWorld }, labelsText: string) => {
    const expectedLabels = [...labelsText.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    assert.ok(expectedLabels.length > 0, `條件標籤清單不可為空：「${labelsText}」`);
    assert.equal(labelsText.replace(/"[^"]+"/g, '').replaceAll('、', '').trim(), '',
      `條件標籤清單格式錯誤：「${labelsText}」`);
    assert.equal(new Set(expectedLabels).size, expectedLabels.length,
      `條件標籤清單不可重複：「${labelsText}」`);

    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);
    const chips = recordsPage.filterChips;
    const actualLabels = await recordsPage.filterChipLabels();
    assert.deepEqual([...actualLabels].sort(), [...expectedLabels].sort(),
      `畫面條件標籤應恰為 ${expectedLabels.join('、')}，實際為 ${actualLabels.join('、')}`);
    await expect(chips).toHaveCount(expectedLabels.length);

    for (const label of expectedLabels) {
      const chip = chips.filter({ hasText: label });
      await expect(chip).toHaveCount(1);
      const removeButton = chip.getByRole('button');
      await expect(removeButton).toHaveCount(1);
      await expect(removeButton).toBeVisible();
      await expect(removeButton).toBeEnabled();
      await removeButton.click({ trial: true });
    }
  },
);

// T467 `分析頁 {月份}的支出、收入與結餘和 {總覽月份}總覽相同`
// 比對分析 API 指定月份的月總計與該月總覽權威 totals。
Then(
  '分析頁 {month}的支出、收入與結餘和 {month}總覽相同',
  async (
    { world }: { world: FrontendWorld },
    analysisMonthLabel: string,
    overviewMonthLabel: string,
  ) => {
    const parseMonth = (label: string) => {
      const match = label.match(/^(\d{4})-(\d{2})$/);
      assert.ok(match, `月份格式錯誤：「${label}」`);
      const monthNumber = Number(match[2]);
      assert.ok(monthNumber >= 1 && monthNumber <= 12, `月份超出範圍：「${label}」`);
      return `${match[1]}-${String(monthNumber).padStart(2, '0')}`;
    };

    const analysisMonth = parseMonth(analysisMonthLabel);
    const overviewMonth = parseMonth(overviewMonthLabel);
    assert.equal(analysisMonth, overviewMonth,
      '分析月份與總覽月份必須相同，才能比較同一期間的收支');

    const page = await world.pageFor(world.currentUserName!);
    const pageUrl = new URL(page.url());
    assert.equal(pageUrl.pathname, PAGE_PATHS['分析'],
      `數字一致性檢查應在分析頁執行，實際網址：${page.url()}`);

    const [analysis, overview] = await Promise.all([
      world.api<{
        monthly?: Array<{ month?: string; expense?: number; income?: number; net?: number }>;
      }>('GET', '/analysis', { query: { fromMonth: analysisMonth, toMonth: analysisMonth } }),
      world.api<{
        totals?: { expense?: number; income?: number; net?: number };
      }>('GET', '/overview', { query: { month: overviewMonth } }),
    ]);
    assert.equal(analysis.status, 200,
      `讀取 ${analysisMonth} 分析總計失敗（${analysis.status}）：${JSON.stringify(analysis.body)}`);
    assert.equal(overview.status, 200,
      `讀取 ${overviewMonth} 總覽總計失敗（${overview.status}）：${JSON.stringify(overview.body)}`);

    const analysisTotals = analysis.body.monthly?.find((item) => item.month === analysisMonth);
    assert.ok(analysisTotals, `GET /analysis 缺少 ${analysisMonth} 月總計`);
    for (const field of ['expense', 'income', 'net'] as const) {
      assert.equal(analysisTotals[field], overview.body.totals?.[field],
        `${analysisMonth} 分析與總覽的 ${field} 不一致：分析 ${analysisTotals[field]}，總覽 ${overview.body.totals?.[field]}`);
    }

    const comparisonTable = page.getByRole('table', { name: '各月明細', exact: true });
    await expect(comparisonTable).toBeVisible();
    const headers = await comparisonTable.getByRole('columnheader').allTextContents();
    const indexes = {
      month: headers.findIndex((header) => header.trim() === '月份'),
      expense: headers.findIndex((header) => header.trim() === '支出'),
      income: headers.findIndex((header) => header.trim() === '收入'),
      net: headers.findIndex((header) => header.trim() === '結餘'),
    };
    assert.ok(Object.values(indexes).every((index) => index >= 0),
      `分析月份表缺少必要欄位：${headers.join('、')}`);
    // 範圍在同一年時月份只寫「10 月」（A02）。
    const monthLabel = `${Number(analysisMonth.slice(5))} 月`;
    const row = comparisonTable.locator('tbody tr').filter({ has: page.getByRole('cell', { name: monthLabel, exact: true }) });
    await expect(row).toHaveCount(1);
    const cells = await row.getByRole('cell').allTextContents();
    const numeric = (text: string) => Number(text.replace(/−/g, '-').replace(/[^\d-]/g, ''));
    assert.equal(cells[indexes.month]!.trim(), monthLabel, `${analysisMonth} 畫面月份不符`);
    for (const field of ['expense', 'income', 'net'] as const) {
      assert.equal(numeric(cells[indexes[field]]!), analysisTotals[field],
        `${analysisMonth} 畫面 ${field} 與 GET /analysis 不符`);
    }
  },
);

// T453 `總覽顯示以下摘要：`
// 驗證指定裝置上的摘要卡數字與 GET /overview 權威 totals 一致。
Then(
  '總覽顯示以下摘要：',
  async ({ world }: { world: FrontendWorld }, table: DataTable) => {
    const userName = world.currentUserName!;
    const page = world.pages.second ?? await world.pageFor(userName);
    const rows = table.hashes();
    assert.ok(rows.length > 0, '總覽摘要 DataTable 至少需要一列');
    const month = new URL(page.url()).searchParams.get('month');
    assert.ok(month, `總覽網址缺少 month 查詢參數：${page.url()}`);

    const overview = await world.api<{
      totals?: { expense?: number; income?: number; net?: number };
    }>('GET', '/overview', { query: { month } }, userName);
    assert.equal(overview.status, 200,
      `讀取 ${month} 總覽權威摘要失敗（${overview.status}）：${JSON.stringify(overview.body)}`);

    const cards = page.getByRole('region', { name: '支出與預算', exact: true });
    await expect(cards).toBeVisible();
    // 項目名稱是畫面上的文字（已花／收入／結餘，不帶月份）；數字帶 $，已花不加負號、收入加「+」、結餘為負時加「−」。
    const fields: Array<[string, { key: 'expense' | 'income' | 'net'; prefix: (value: number) => string }]> = [
      ['結餘', { key: 'net', prefix: (value) => value < 0 ? '−' : '' }],
      ['已花', { key: 'expense', prefix: () => '' }],
      ['收入', { key: 'income', prefix: (value) => value > 0 ? '+' : '' }],
    ];
    for (const row of rows) {
      const label = row['項目']?.trim() ?? '';
      const valueText = row['值']?.trim().replaceAll(',', '') ?? '';
      const field = fields.find(([name]) => name === label)?.[1];
      assert.ok(field, `不支援的總覽摘要項目：「${label}」`);
      const value = Number(valueText);
      assert.ok(Number.isSafeInteger(value), `總覽摘要「${label}」值無效：「${row['值']}」`);
      assert.equal(overview.body.totals?.[field.key], value,
        `GET /overview 的「${label}」應為 ${value}`);
      const isExpense = field.key === 'expense';
      const card = isExpense
        ? cards.locator('.budget-figure').filter({ has: page.getByRole('link', { name: label, exact: true }) })
        : page.locator('.overview-financial-item').filter({ has: page.getByText(label, { exact: true }) });
      await expect(card).toHaveCount(1);
      await expect(card.locator(isExpense ? '.budget-expense-value' : 'strong')).toHaveText(`${field.prefix(value)}$${new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 }).format(Math.abs(value))}`);
    }
  },
);

// T457 `往來摘要顯示待收回 {待收回}、待歸還 {待歸還}，並標示 "{標示}"`
// 比對所選月份的摘要卡與 debtSummary 權威值，並確認切換回本月後金額不變。
Then(
  '往來摘要顯示待收回 {amount}、待歸還 {amount}，並標示 {string}',
  async (
    { world }: { world: FrontendWorld },
    receivable: number,
    payable: number,
    asOfLabel: string,
  ) => {
    const page = await world.pageFor(world.currentUserName!);
    const selectedMonth = new URL(page.url()).searchParams.get('month');
    assert.ok(selectedMonth, `總覽網址缺少 month 查詢參數：${page.url()}`);

    const verifyDebtSummary = async (month: string) => {
      const overview = await world.api<{
        debtSummary?: { receivableTotal?: number; payableTotal?: number };
      }>('GET', '/overview', { query: { month } });
      assert.equal(overview.status, 200,
        `讀取 ${month} 往來摘要失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
      assert.deepEqual(overview.body.debtSummary, {
        asOf: '2026-11-25',
        receivableTotal: receivable,
        payableTotal: payable,
      }, `${month} 的 debtSummary 權威狀態不符`);
    };

    const section = page.getByRole('region', { name: '往來摘要', exact: true });
    await expect(section).toBeVisible();
    await expect(section.getByText(asOfLabel, { exact: true })).toBeVisible();
    await expect(section.getByText('待收回', { exact: true })).toBeVisible();
    await expect(section.getByText(`$${new Intl.NumberFormat('zh-TW').format(receivable)}`, { exact: true })).toBeVisible();
    await expect(section.getByText('待歸還', { exact: true })).toBeVisible();
    await expect(section.getByText(`$${new Intl.NumberFormat('zh-TW').format(payable)}`, { exact: true })).toBeVisible();
    await verifyDebtSummary(selectedMonth);

    const returnButton = new OverviewPage(page).returnToMonthButton;
    if (await returnButton.isVisible().catch(() => false)) {
      const responsePromise = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return response.request().method() === 'GET' &&
          url.pathname === '/api/v1/overview' &&
          url.searchParams.get('month') === '2026-11';
      });
      await returnButton.click();
      const response = await responsePromise;
      assert.equal(response.status(), 200, '切回本月時總覽 API 應成功');
      await settle(page);
    } else {
      const responsePromise = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return response.request().method() === 'GET' &&
          url.pathname === '/api/v1/overview' &&
          url.searchParams.get('month') === '2026-11';
      });
      await page.goto(`/overview?month=2026-11`);
      const response = await responsePromise;
      assert.equal(response.status(), 200, '切換至本月時總覽 API 應成功');
      await settle(page);
    }
    await verifyDebtSummary('2026-11');
  },
);

// T437 `"{使用者}" 的帳本有以下收支：`
// 依 DataTable 逐列建立交易，分類與付款來源使用指定值或 DSL 預設值。
Given(
  '{string} 的帳本有以下收支：',
  async ({ world }: { world: FrontendWorld }, userName: string, table: DataTable) => {
    const rows = table.hashes();
    assert.ok(rows.length > 0, "收支 DataTable 至少需要一筆資料");
    world.currentUserName = userName;

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; sourceType: string; archived: boolean }>;
    }>("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    const categories = settings.body.categories ?? [];
    const paymentSources = settings.body.paymentSources ?? [];

    const ensureCategory = async (name: string, kind: "expense" | "income") => {
      let category = categories.find((item) => item.name === name && item.kind === kind && !item.archived);
      if (!category) {
        const created = await world.api<{ categoryId?: string }>("POST", "/categories", {
          body: { name, kind },
        }, userName);
        assert.equal(created.status, 201,
          `建立${kind === "expense" ? "支出" : "收入"}分類「${name}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
        assert.ok(created.body.categoryId, `建立分類「${name}」的回應缺少 categoryId`);
        category = { categoryId: created.body.categoryId, name, kind, archived: false };
        categories.push(category);
      }
      return category;
    };

    const ensurePaymentSource = async (name: string) => {
      let source = paymentSources.find((item) => item.name === name && !item.archived);
      if (!source) {
        const sourceType = name === "現金" ? "cash" : "credit_card";
        const created = await world.api<{
          paymentSourceId?: string;
          name?: string;
          sourceType?: string;
        }>("POST", "/payment-sources", {
          body: { name, sourceType },
        }, userName);
        assert.equal(created.status, 201,
          `建立付款來源「${name}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
        assert.ok(created.body.paymentSourceId, `建立付款來源「${name}」的回應缺少 paymentSourceId`);
        source = {
          paymentSourceId: created.body.paymentSourceId,
          name: created.body.name ?? name,
          sourceType: created.body.sourceType ?? sourceType,
          archived: false,
        };
        paymentSources.push(source);
      }
      return source;
    };

    for (const [index, row] of rows.entries()) {
      const kindText = row["類型"]?.trim();
      const kind = kindText === "支出" ? "expense" : kindText === "收入" ? "income" : undefined;
      assert.ok(kind, `第 ${index + 1} 筆類型必須是「支出」或「收入」`);
      const amountText = row["金額"]?.trim().replaceAll(",", "");
      const amount = Number(amountText);
      assert.ok(Number.isSafeInteger(amount) && amount > 0, `第 ${index + 1} 筆金額無效：「${row["金額"]}」`);
      const title = row["項目"]?.trim();
      const transactionDate = row["記帳日期"]?.trim();
      assert.ok(title, `第 ${index + 1} 筆缺少項目`);
      assert.match(transactionDate ?? "", /^\d{4}-\d{2}-\d{2}$/, `第 ${index + 1} 筆記帳日期格式無效`);

      const categoryName = row["分類"]?.trim() || (kind === "expense" ? "餐飲" : "薪資");
      const category = await ensureCategory(categoryName, kind);
      const body: Record<string, unknown> = {
        kind,
        amount,
        title,
        transactionDate,
        categoryId: category.categoryId,
      };
      // N01：有商家欄時一併送出（空白儲存格表示沒有商家）。
      const merchant = row["商家"]?.trim();
      if (merchant) body.merchant = merchant;
      if (kind === "expense") {
        const sourceName = row["付款來源"]?.trim() || "現金";
        const paymentSource = await ensurePaymentSource(sourceName);
        body.paymentMethod = paymentSource.sourceType === "cash" ? "cash" : "credit_card";
        body.paymentSourceId = paymentSource.paymentSourceId;
      }

      const created = await world.api<{ transactionId?: string; version?: number }>("POST", "/transactions", {
        body,
      }, userName);
      assert.equal(created.status, 201,
        `建立${kind === "expense" ? "支出" : "收入"}「${title}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.transactionId, `建立收支「${title}」的回應缺少 transactionId`);

      const stored = await world.api<{
        transactionId?: string;
        kind?: string;
        amount?: number;
        title?: string;
        transactionDate?: string;
        version?: number;
        category?: { categoryId?: string; name?: string } | null;
        paymentSource?: { paymentSourceId?: string; name?: string } | null;
      }>("GET", `/transactions/${created.body.transactionId}`, {}, userName);
      assert.equal(stored.status, 200,
        `讀取收支「${title}」失敗（${stored.status}）：${JSON.stringify(stored.body)}`);
      assert.deepEqual({
        transactionId: stored.body.transactionId,
        kind: stored.body.kind,
        amount: stored.body.amount,
        title: stored.body.title,
        transactionDate: stored.body.transactionDate,
        categoryId: stored.body.category?.categoryId,
        categoryName: stored.body.category?.name,
        paymentSourceId: stored.body.paymentSource?.paymentSourceId ?? null,
        paymentSourceName: stored.body.paymentSource?.name ?? null,
      }, {
        transactionId: created.body.transactionId,
        kind,
        amount,
        title,
        transactionDate,
        categoryId: category.categoryId,
        categoryName,
        paymentSourceId: body.paymentSourceId ?? null,
        paymentSourceName: kind === "expense" ? (body.paymentSourceId
          ? paymentSources.find((source) => source.paymentSourceId === body.paymentSourceId)?.name ?? null
          : null) : null,
      }, `收支「${title}」的權威狀態不符`);
      world.transactions[title] = { id: created.body.transactionId, version: stored.body.version };
    }
  },
);

// T443 `"{使用者}" 正在本月 {月份}的總覽`
// 依測試時鐘確認月份參數確為本月，不帶月份查詢開啟總覽並等待本月標題。
Given(
  '{string} 正在本月 {month}的總覽',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    const clockResponse = await testEndpointAt(world.baseUrl, 'GET', 'clock');
    assert.equal(clockResponse.status, 200, `讀取測試時鐘失敗（${clockResponse.status}）`);
    const clock = await clockResponse.json() as { now?: string };
    assert.ok(clock.now, '測試時鐘回應缺少 now');

    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date(clock.now));
    const year = parts.find((part) => part.type === 'year')?.value;
    const monthNumber = parts.find((part) => part.type === 'month')?.value;
    assert.ok(year && monthNumber, `無法從測試時鐘解析台北月份「${clock.now}」`);
    assert.equal(month, `${year}-${monthNumber}`, `Given 月份 ${month} 必須是測試時鐘的本月`);

    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.goto(PAGE_PATHS['總覽']!);
    await settle(page);
    assert.equal(new URL(page.url()).searchParams.has('month'), false, '本月總覽不得帶月份查詢參數');
    await expect(new OverviewPage(page).currentMonthDescription).toHaveText(`${year} 年 ${Number(monthNumber)} 月`);
  },
);

// T442 `"{使用者}" 正在 {月份}的總覽`
// 導向指定月份的總覽，等總覽 API 與本月摘要區載入完成。
Given(
  '{string} 正在 {month}的總覽',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const overviewResponse = page.waitForResponse((response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/v1/overview",
    );
    await page.goto(`${PAGE_PATHS["總覽"]}?month=${encodeURIComponent(month)}`);
    const response = await overviewResponse;
    assert.equal(response.status(), 200, `載入 ${month} 總覽失敗（${response.status()}）`);
    await settle(page);
    await expect(page.getByRole("region", { name: "支出與預算", exact: true })).toBeVisible();
  },
);

// T446 `"{使用者}" 開啟 {月份}的總覽`
// 導向指定月份的總覽，等待 overview API 完成及摘要區載入。
When(
  '{string} 開啟 {month}的總覽',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const overviewResponsePromise = page.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/overview',
    );
    await page.goto(`${PAGE_PATHS['總覽']}?month=${encodeURIComponent(month)}`);
    const overviewResponse = await overviewResponsePromise;
    assert.equal(overviewResponse.status(), 200,
      `載入 ${month} 總覽失敗（${overviewResponse.status()}）`);
    await settle(page);
    await expect(page.getByRole('region', { name: '支出與預算', exact: true })).toBeVisible();
  },
);

// T440 `"{使用者}" 的 {月份}總支出預算為 {預算}，已使用 {已使用}`
// 設定指定月份的總支出預算（可為 0）；已使用 > 0 時建立一筆同月支出，為 0 時不建立，供總覽剩餘額度驗證。
Given(
  '{string} 的 {month}總支出預算為 {amount}，已使用 {amount}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    month: string,
    totalBudget: number,
    usedAmount: number,
  ) => {
    assert.ok(Number.isSafeInteger(totalBudget) && totalBudget >= 0,
      `總支出預算不可為負數，實際為 ${totalBudget}`);
    assert.ok(Number.isSafeInteger(usedAmount) && usedAmount >= 0,
      `已使用金額不可為負數，實際為 ${usedAmount}`);
    world.currentUserName = userName;

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; sourceType: string; archived: boolean }>;
    }>('GET', '/settings', {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);

    let category = settings.body.categories?.find((item) =>
      item.name === '餐飲' && item.kind === 'expense' && !item.archived,
    );
    if (!category) {
      const created = await world.api<{ categoryId?: string }>('POST', '/categories', {
        body: { name: '餐飲', kind: 'expense' },
      }, userName);
      assert.equal(created.status, 201,
        `建立支出分類「餐飲」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.categoryId, '建立支出分類「餐飲」的回應缺少 categoryId');
      category = { categoryId: created.body.categoryId, name: '餐飲', kind: 'expense', archived: false };
    }

    let paymentSource = settings.body.paymentSources?.find((item) =>
      item.name === '現金' && !item.archived,
    );
    if (!paymentSource) {
      const created = await world.api<{ paymentSourceId?: string; sourceType?: string }>('POST', '/payment-sources', {
        body: { name: '現金', sourceType: 'cash' },
      }, userName);
      assert.equal(created.status, 201,
        `建立付款來源「現金」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.paymentSourceId, '建立付款來源「現金」的回應缺少 paymentSourceId');
      paymentSource = {
        paymentSourceId: created.body.paymentSourceId,
        name: '現金',
        sourceType: created.body.sourceType ?? 'cash',
        archived: false,
      };
    }

    const budget = await world.api<{ total?: { budgetAmount?: number | null } }>(
      'PUT', `/budgets/${month}`, {
        ifMatch: 0,
        body: { totalBudget, categoryBudgets: [], expectedIncome: null },
      }, userName,
    );
    assert.equal(budget.status, 200,
      `設定 ${month} 總支出預算失敗（${budget.status}）：${JSON.stringify(budget.body)}`);
    assert.equal(budget.body.total?.budgetAmount, totalBudget, `${month} 總支出預算未保存`);
    if (usedAmount === 0) return;

    const title = `總覽預算用量 ${month}`;
    const expense = await world.api<{ transactionId?: string; version?: number }>('POST', '/transactions', {
      body: {
        kind: 'expense',
        amount: usedAmount,
        title,
        transactionDate: `${month}-05`,
        categoryId: category.categoryId,
        paymentMethod: 'cash',
        paymentSourceId: paymentSource.paymentSourceId,
      },
    }, userName);
    assert.equal(expense.status, 201,
      `建立 ${month} 預算用量支出失敗（${expense.status}）：${JSON.stringify(expense.body)}`);
    assert.ok(expense.body.transactionId, '建立預算用量支出回應缺少 transactionId');

    const stored = await world.api<{ amount?: number; title?: string; transactionDate?: string }>(
      'GET', `/transactions/${expense.body.transactionId}`, {}, userName,
    );
    assert.equal(stored.status, 200, `重新讀取預算用量支出失敗（${stored.status}）`);
    assert.deepEqual(
      { amount: stored.body.amount, title: stored.body.title, transactionDate: stored.body.transactionDate },
      { amount: usedAmount, title, transactionDate: `${month}-05` },
      '建立的預算用量支出權威狀態不符',
    );
    world.transactions[title] = { id: expense.body.transactionId, version: expense.body.version };
  },
);

// T438 `"{使用者}" 在 {日期} 借給 "{對象}" {金額}`
// 透過 API 建立一筆方向為 lent 的手動往來，並記錄 debtId 供同一情境後續使用。
Given(
  '{string} 在 {date} 借給 {string} {amount}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    occurredOn: string,
    counterpartyName: string,
    originalAmount: number,
  ) => {
    assert.ok(Number.isSafeInteger(originalAmount) && originalAmount > 0,
      `借出金額必須是正整數，實際為 ${originalAmount}`);
    world.currentUserName = userName;

    const created = await world.api<{
      debtId?: string;
      direction?: string;
      originalAmount?: number;
      counterparty?: { counterpartyId?: string; name?: string };
    }>('POST', '/debts', {
      body: {
        counterparty: { newName: counterpartyName },
        direction: 'lent',
        originalAmount,
        occurredOn,
      },
    }, userName);
    assert.equal(created.status, 201,
      `建立借給「${counterpartyName}」的往來失敗（${created.status}）：${JSON.stringify(created.body)}`);
    assert.ok(created.body.debtId, '建立借出往來回應缺少 debtId');
    assert.ok(created.body.counterparty?.counterpartyId, '建立借出往來回應缺少 counterpartyId');
    assert.equal(created.body.direction, 'lent', '借出往來方向不符');
    assert.equal(created.body.originalAmount, originalAmount, '借出往來金額不符');
    assert.equal(created.body.counterparty.name, counterpartyName, '借出往來對象不符');

    const debtsForName = world.debts[counterpartyName] ??= {};
    let key = `lent:${occurredOn}`;
    for (let suffix = 2; key in debtsForName; suffix += 1) key = `lent:${occurredOn}#${suffix}`;
    debtsForName[key] = {
      id: created.body.debtId,
      direction: 'lent',
      counterpartyId: created.body.counterparty.counterpartyId,
    };
  },
);

// T439 `"{使用者}" 有待收回 {待收回}、待歸還 {待歸還} 的未結清往來`
// 以 API 建立一筆借出與一筆借入，並核對未結清往來的兩側合計。
Given(
  '{string} 有待收回 {amount}、待歸還 {amount} 的未結清往來',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    receivableAmount: number,
    payableAmount: number,
  ) => {
    assert.ok(Number.isSafeInteger(receivableAmount) && receivableAmount > 0,
      `待收回金額必須是正整數，實際為 ${receivableAmount}`);
    assert.ok(Number.isSafeInteger(payableAmount) && payableAmount > 0,
      `待歸還金額必須是正整數，實際為 ${payableAmount}`);
    world.currentUserName = userName;

    const entries: Array<{
      counterpartyName: string;
      direction: 'lent' | 'borrowed';
      amount: number;
    }> = [
      { counterpartyName: '小明', direction: 'lent', amount: receivableAmount },
      { counterpartyName: '小華', direction: 'borrowed', amount: payableAmount },
    ];
    for (const entry of entries) {
      const created = await world.api<{
        debtId?: string;
        direction?: string;
        originalAmount?: number;
        counterparty?: { counterpartyId?: string; name?: string };
      }>('POST', '/debts', {
        body: {
          counterparty: { newName: entry.counterpartyName },
          direction: entry.direction,
          originalAmount: entry.amount,
          occurredOn: '2026-10-15',
        },
      }, userName);
      assert.equal(created.status, 201,
        `建立「${entry.counterpartyName}」未結清往來失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.debtId, `建立「${entry.counterpartyName}」往來回應缺少 debtId`);
      assert.equal(created.body.direction, entry.direction);
      assert.equal(created.body.originalAmount, entry.amount);
      assert.equal(created.body.counterparty?.name, entry.counterpartyName);
      world.debts[entry.counterpartyName] ??= {};
      world.debts[entry.counterpartyName]![entry.direction] = {
        id: created.body.debtId,
        direction: entry.direction,
        counterpartyId: created.body.counterparty?.counterpartyId,
      };
    }

    const board = await world.api<{
      receivable?: { total?: number };
      payable?: { total?: number };
    }>('GET', '/debts', { query: { status: 'open' } }, userName);
    assert.equal(board.status, 200,
      `讀取未結清往來合計失敗（${board.status}）：${JSON.stringify(board.body)}`);
    assert.equal(board.body.receivable?.total, receivableAmount, '待收回合計與建立的借出往來不符');
    assert.equal(board.body.payable?.total, payableAmount, '待歸還合計與建立的借入往來不符');
  },
);

// T441 `"{使用者}" 的 {月份}本月支出為 {支出}、本月收入為 {收入}`
// 各建立一筆指定月份支出與收入，回讀交易權威狀態並保存至 world。
Given(
  '{string} 的 {month}本月支出為 {amount}、本月收入為 {amount}',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    month: string,
    expenseAmount: number,
    incomeAmount: number,
  ) => {
    assert.ok(Number.isSafeInteger(expenseAmount) && expenseAmount > 0,
      `本月支出必須是正整數，實際為 ${expenseAmount}`);
    assert.ok(Number.isSafeInteger(incomeAmount) && incomeAmount > 0,
      `本月收入必須是正整數，實際為 ${incomeAmount}`);
    world.currentUserName = userName;

    const settings = await world.api<{
      categories?: Array<{ categoryId: string; name: string; kind: string; archived: boolean }>;
      paymentSources?: Array<{ paymentSourceId: string; name: string; sourceType: string; archived: boolean }>;
    }>('GET', '/settings', {}, userName);
    assert.equal(settings.status, 200,
      `讀取「${userName}」帳本設定失敗（${settings.status}）：${JSON.stringify(settings.body)}`);
    const categories = settings.body.categories ?? [];
    const ensureCategory = async (name: string, kind: 'expense' | 'income') => {
      let category = categories.find((item) => item.name === name && item.kind === kind && !item.archived);
      if (!category) {
        const created = await world.api<{ categoryId?: string }>('POST', '/categories', {
          body: { name, kind },
        }, userName);
        assert.equal(created.status, 201,
          `建立${kind === 'expense' ? '支出' : '收入'}分類「${name}」失敗（${created.status}）`);
        assert.ok(created.body.categoryId, `建立分類「${name}」的回應缺少 categoryId`);
        category = { categoryId: created.body.categoryId, name, kind, archived: false };
        categories.push(category);
      }
      return category;
    };
    let cash = settings.body.paymentSources?.find((item) => item.name === '現金' && !item.archived);
    if (!cash) {
      const created = await world.api<{ paymentSourceId?: string }>('POST', '/payment-sources', {
        body: { name: '現金', sourceType: 'cash' },
      }, userName);
      assert.equal(created.status, 201,
        `建立付款來源「現金」失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.paymentSourceId, '建立付款來源「現金」的回應缺少 paymentSourceId');
      cash = { paymentSourceId: created.body.paymentSourceId, name: '現金', sourceType: 'cash', archived: false };
    }

    const entries: Array<{
      kind: 'expense' | 'income';
      amount: number;
      title: string;
      categoryName: string;
    }> = [
      { kind: 'expense' as const, amount: expenseAmount, title: `${month}總覽支出`, categoryName: '餐飲' },
      { kind: 'income' as const, amount: incomeAmount, title: `${month}總覽收入`, categoryName: '薪資' },
    ];
    for (const entry of entries) {
      const category = await ensureCategory(entry.categoryName, entry.kind);
      const transactionRequest: Record<string, unknown> = {
        kind: entry.kind,
        amount: entry.amount,
        title: entry.title,
        transactionDate: `${month}-15`,
        categoryId: category.categoryId,
        ...(entry.kind === 'expense' ? {
          paymentMethod: 'cash',
          paymentSourceId: cash.paymentSourceId,
        } : {}),
      };
      const created = await world.api<{ transactionId?: string }>(
        'POST', '/transactions', { body: transactionRequest }, userName,
      );
      assert.equal(created.status, 201,
        `建立${entry.kind === 'expense' ? '支出' : '收入'}失敗（${created.status}）：${JSON.stringify(created.body)}`);
      assert.ok(created.body.transactionId, `建立「${entry.title}」回應缺少 transactionId`);
      const stored = await world.api<{
        transactionId?: string;
        kind?: string;
        amount?: number;
        title?: string;
        transactionDate?: string;
        version?: number;
      }>('GET', `/transactions/${created.body.transactionId}`, {}, userName);
      assert.equal(stored.status, 200,
        `重新讀取「${entry.title}」失敗（${stored.status}）：${JSON.stringify(stored.body)}`);
      assert.deepEqual(
        {
          transactionId: stored.body.transactionId,
          kind: stored.body.kind,
          amount: stored.body.amount,
          title: stored.body.title,
          transactionDate: stored.body.transactionDate,
        },
        {
          transactionId: created.body.transactionId,
          kind: entry.kind,
          amount: entry.amount,
          title: entry.title,
          transactionDate: `${month}-15`,
        },
        `「${entry.title}」的權威交易資料不符`,
      );
      world.transactions[entry.title] = { id: created.body.transactionId, version: stored.body.version };
    }
  },
);

// T444 `"{使用者}" 正在 {月份}的所有紀錄`
// 前往帶月份條件的所有紀錄，等待列表 API 回應與畫面標題載入。
Given(
  '{string} 正在 {month}的所有紀錄',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsResponsePromise = page.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/records' &&
      new URL(response.url()).searchParams.get('month') === month,
    );

    await page.goto(`${PAGE_PATHS['所有紀錄']}?month=${encodeURIComponent(month)}`);
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `讀取「${month}」所有紀錄失敗（${recordsResponse.status()}）`);
    assert.equal(new URL(recordsResponse.url()).searchParams.get('month'), month,
      `所有紀錄頁面應載入「${month}」的列表`);
    await settle(page);
    await expect(page.getByRole('heading', { name: '所有紀錄', exact: true })).toBeVisible();
  },
);

// T013 `"{使用者}" 正在全部月份的所有紀錄`
// 前往 month=all 的所有紀錄（列表檢視），等待不帶月份與期間的 GET /records 回應、列表載入完成，月份切換器顯示「全部月份」。
Given(
  '{string} 正在全部月份的所有紀錄',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsResponsePromise = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') return false;
      const url = new URL(response.url());
      return url.pathname === '/api/v1/records' &&
        !url.searchParams.has('month') && !url.searchParams.has('from') && !url.searchParams.has('to');
    });

    await page.goto(`${PAGE_PATHS['所有紀錄']}?month=all`);
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `讀取全部月份所有紀錄失敗（${recordsResponse.status()}）`);
    await settle(page);
    const recordsList = page.getByRole('region', { name: '紀錄列表', exact: true });
    await expect(recordsList).toBeVisible();
    await expect(recordsList).toHaveAttribute('aria-busy', 'false');
    await expect(new RecordsPage(page).anyCalendar).toHaveCount(0);
    await expect(page.getByRole('button', { name: '月份', exact: true })).toHaveText('全部月份');
  },
);

// T014 `"{使用者}" 正在期間 {起日}至 {迄日}的所有紀錄`
// 前往帶 from、to 的所有紀錄（列表檢視，與分析頁帶入的網址相同），等列表載入完成、月份切換器顯示「自訂期間」。
Given(
  '{string} 正在期間 {date} 至 {date} 的所有紀錄',
  async ({ world }: { world: FrontendWorld }, userName: string, from: string, to: string) => {
    assert.ok(from <= to, `起日 ${from} 不可晚於迄日 ${to}`);
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsResponsePromise = page.waitForResponse((response) => {
      if (response.request().method() !== 'GET') return false;
      const url = new URL(response.url());
      return url.pathname === '/api/v1/records' &&
        url.searchParams.get('from') === from && url.searchParams.get('to') === to;
    });

    await page.goto(`${PAGE_PATHS['所有紀錄']}?${new URLSearchParams({ from, to }).toString()}`);
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `讀取期間 ${from} 至 ${to} 的所有紀錄失敗（${recordsResponse.status()}）`);
    assert.equal(new URL(recordsResponse.url()).searchParams.has('month'), false,
      '自訂期間的 GET /records 不應帶 month');
    await settle(page);
    const recordsList = page.getByRole('region', { name: '紀錄列表', exact: true });
    await expect(recordsList).toBeVisible();
    await expect(recordsList).toHaveAttribute('aria-busy', 'false');
    await expect(new RecordsPage(page).anyCalendar).toHaveCount(0);
    await expect(page.getByRole('button', { name: '月份', exact: true })).toHaveText('自訂期間');
  },
);

// T011 `"{使用者}" 正在 {月份}所有紀錄的月曆`
// 前往帶該月份與 view=calendar 的所有紀錄，等 GET /records 回應完成、月曆日期格出現。
Given(
  '{string} 正在 {month}所有紀錄的月曆',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsResponsePromise = page.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/records' &&
      new URL(response.url()).searchParams.get('month') === month,
    );

    await page.goto(`${PAGE_PATHS['所有紀錄']}?month=${encodeURIComponent(month)}&view=calendar`);
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `讀取「${month}」所有紀錄的月曆失敗（${recordsResponse.status()}）`);
    await settle(page);

    const recordsPage = new RecordsPage(page);
    await expect(recordsPage.calendar(month)).toBeVisible();
    await expect(recordsPage.dayCell(`${month}-01`)).toBeVisible();
  },
);

// T012 `"{使用者}" 正在 {月份}所有紀錄的月曆，並選取 {日期}`
// 同 T011 前往帶該月份與 view=calendar 的所有紀錄並等日期格出現，再點選該日期格，等當天明細標題為該日期。
Given(
  '{string} 正在 {month}所有紀錄的月曆，並選取 {date}',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string, date: string) => {
    assert.equal(date.slice(0, 7), month, `選取的日期 ${date} 必須在 ${month} 內`);

    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsResponsePromise = page.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/records' &&
      new URL(response.url()).searchParams.get('month') === month,
    );

    await page.goto(`${PAGE_PATHS['所有紀錄']}?month=${encodeURIComponent(month)}&view=calendar`);
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `讀取「${month}」所有紀錄的月曆失敗（${recordsResponse.status()}）`);
    await settle(page);

    const recordsPage = new RecordsPage(page);
    await expect(recordsPage.calendar(month)).toBeVisible();
    const dayCell = recordsPage.dayCell(date);
    await expect(dayCell).toBeVisible();

    await dayCell.click();
    const [year, monthNumber, day] = date.split('-').map(Number) as [number, number, number];
    const weekday = '日一二三四五六'[new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay()];
    await expect(recordsPage.dayDetailHeading).toHaveText(new RegExp(`^${monthNumber} 月 ${day} 日（${weekday}）`));
  },
);

// T445 `"{使用者}" 在另一台手機以 {尺寸} 的螢幕登入同一個帳號`
// 保留主要裝置並以同一帳號 cookie 建立指定 viewport 的第二個 browser context。
Given(
  /^"([^"]+)" 在另一台手機以 (\d+\s*×\s*\d+) 的螢幕登入同一個帳號$/,
  async ({ world }: { world: FrontendWorld }, userName: string, dimensions: string) => {
    const match = dimensions.match(/^\s*(\d+)\s*×\s*(\d+)\s*$/);
    assert.ok(match, `螢幕尺寸格式不正確：「${dimensions}」`);
    const viewport: Viewport = { width: Number(match[1]), height: Number(match[2]) };
    assert.ok(Number.isSafeInteger(viewport.width) && viewport.width > 0 &&
      Number.isSafeInteger(viewport.height) && viewport.height > 0,
    `螢幕尺寸必須是正整數：「${dimensions}」`);

    world.currentUserName = userName;
    const primaryPage = await world.pageFor(userName);
    const secondPage = await world.openSecondContext(userName, viewport);
    assert.notStrictEqual(secondPage.context(), primaryPage.context(),
      '第二台手機必須使用獨立的 browser context');
    assert.equal(primaryPage.isClosed(), false,
      '建立第二台手機 context 不得關閉主要裝置');
    assert.deepEqual(secondPage.viewportSize(), viewport,
      `第二台手機 viewport 應為 ${viewport.width} × ${viewport.height}`);

    const [cookieName, ...cookieValueParts] = (await world.user(userName)).cookie.split('=');
    const primarySession = (await primaryPage.context().cookies(world.baseUrl))
      .find((cookie) => cookie.name === cookieName);
    assert.equal(primarySession?.value, cookieValueParts.join('='),
      '建立第二台手機後主要裝置必須保留原帳號 session');
    const secondSession = (await secondPage.context().cookies(world.baseUrl))
      .find((cookie) => cookie.name === cookieName);
    assert.equal(secondSession?.value, cookieValueParts.join('='),
      '第二台手機必須使用同一個帳號 session');

    const overviewResponsePromise = secondPage.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/overview',
    );
    await secondPage.goto(PAGE_PATHS['總覽']!);
    const overviewResponse = await overviewResponsePromise;
    assert.equal(overviewResponse.status(), 200,
      `第二台手機登入後讀取總覽失敗（${overviewResponse.status()}）`);
    await settle(secondPage);
  },
);

// T447 `"{使用者}" 在另一台手機開啟 {月份}的總覽`
// 在已登入同一帳號的第二個 browser context 開啟指定月份總覽並等待摘要載入。
When(
  '{string} 在另一台手機開啟 {month}的總覽',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    assert.ok(world.users[userName], `找不到使用者「${userName}」的登入狀態`);
    const secondPage = world.pages.second;
    assert.ok(secondPage, '尚未建立另一台手機的 browser context');

    const overviewResponsePromise = secondPage.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/overview',
    );
    await secondPage.goto(`${PAGE_PATHS['總覽']}?month=${encodeURIComponent(month)}`);
    const overviewResponse = await overviewResponsePromise;
    assert.equal(overviewResponse.status(), 200,
      `另一台手機載入 ${month} 總覽失敗（${overviewResponse.status()}）`);
    assert.equal(new URL(overviewResponse.url()).searchParams.get('month'), month,
      `另一台手機的總覽 API 應載入「${month}」`);
    await settle(secondPage);
    await expect(secondPage.getByRole('region', { name: '支出與預算', exact: true })).toBeVisible();
  },
);

// T449 `"{使用者}" 開啟 {月份}的所有紀錄`
// 開啟所有紀錄後透過月份選擇器切換月份，並等待列表與摘要完成載入。
When(
  '{string} 開啟 {month}的所有紀錄',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.goto(PAGE_PATHS['所有紀錄']!);
    await expect(page.getByRole('heading', { name: '所有紀錄', exact: true })).toBeVisible();

    const recordsResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' &&
        url.pathname === '/api/v1/records' &&
        url.searchParams.get('month') === month;
    });
    await chooseMonth(page, '月份', month);
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `讀取「${month}」所有紀錄失敗（${recordsResponse.status()}）`);
    await settle(page);
    await expect(page.getByRole('heading', { name: '所有紀錄', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: '紀錄列表', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '月份', exact: true })).toHaveText(`${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`);
  },
);

// T015 `"{使用者}" 切換為月曆`
// 在合計列旁的檢視切換點選「月曆」，等 GET /records 回應完成、月曆日期格出現。
When(
  '{string} 切換為月曆',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsPage = new RecordsPage(page);
    const calendarToggle = recordsPage.viewToggle('月曆');

    await chooseMantineRadio(calendarToggle);
    await settle(page);

    await expect(recordsPage.anyCalendar).toBeVisible();
    await expect(recordsPage.dayCells.first()).toBeVisible();
  },
);

// T016 `"{使用者}" 開啟 {月份}所有紀錄的月曆`
// 開啟所有紀錄、用月份選擇器選擇該月份，再從檢視切換點選「月曆」；等該月月曆的日期格與當天明細出現。
When(
  '{string} 開啟 {month}所有紀錄的月曆',
  async ({ world }: { world: FrontendWorld }, userName: string, month: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsPage = new RecordsPage(page);
    const monthControl = page.getByRole('button', { name: '月份', exact: true });
    const monthText = `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`;

    // 進頁時預設本月；先掛等待，該月就是預設月份時由初次載入的 GET /records 滿足，否則由選擇月份觸發。
    const recordsResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' &&
        url.pathname === '/api/v1/records' &&
        url.searchParams.get('month') === month;
    });
    await page.goto(PAGE_PATHS['所有紀錄']!);
    await expect(page.getByRole('heading', { name: '所有紀錄', exact: true })).toBeVisible();
    await expect(monthControl).toBeVisible();
    if ((await monthControl.textContent())?.trim() !== monthText) {
      await chooseMonth(page, '月份', month);
    }
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `讀取「${month}」所有紀錄失敗（${recordsResponse.status()}）`);
    await settle(page);
    await expect(monthControl).toHaveText(monthText);

    const calendarToggle = recordsPage.viewToggle('月曆');
    await chooseMantineRadio(calendarToggle);
    await settle(page);

    await expect(recordsPage.calendar(month)).toBeVisible();
    await expect(recordsPage.dayCell(`${month}-01`)).toBeVisible();
    await expect(recordsPage.dayDetail).toBeVisible();
    await expect(recordsPage.dayDetailHeading).toBeVisible();
  },
);

// T452 `"{使用者}" 在分析頁比較 {起月}與 {迄月}`
// 以指定起迄月份開啟分析頁，等待對應分析 API 回應完成。
When(
  '{string} 在分析頁比較 {month}與 {int} 月',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    fromMonth: string,
    toMonthNumber: number,
  ) => {
    assert.ok(toMonthNumber >= 1 && toMonthNumber <= 12,
      `分析迄月月份超出範圍：${toMonthNumber}`);
    const toMonth = `${fromMonth.slice(0, 4)}-${String(toMonthNumber).padStart(2, '0')}`;
    assert.ok(fromMonth <= toMonth,
      `分析範圍起月 ${fromMonth} 不可晚於迄月 ${toMonth}`);
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const analysisResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' &&
        url.pathname === '/api/v1/analysis' &&
        url.searchParams.get('fromMonth') === fromMonth &&
        url.searchParams.get('toMonth') === toMonth;
    });
    const analysisUrl = new URL(PAGE_PATHS['分析']!, world.baseUrl);
    analysisUrl.searchParams.set('fromMonth', fromMonth);
    analysisUrl.searchParams.set('toMonth', toMonth);
    await page.goto(analysisUrl.toString());
    const analysisResponse = await analysisResponsePromise;
    assert.equal(analysisResponse.status(), 200,
      `讀取 ${fromMonth} 至 ${toMonth} 分析資料失敗（${analysisResponse.status()}）`);
    await settle(page);
    await expect(page.getByRole('region', { name: '趨勢摘要', exact: true })).toBeVisible();
  },
);

// 2026-11-22 改版：結餘（原淨收支）的說明收在 ⓘ，平常不直接顯示。
Then(
  '結餘旁沒有直接顯示 {string}',
  async ({ world }: { world: FrontendWorld }, explanation: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const netCard = page.locator('.overview-financial-item').filter({ hasText: '結餘' });
    await expect(netCard).toHaveCount(1);
    expect(await netCard.innerText()).not.toContain(explanation);
    await expect(netCard.getByRole('button', { name: /結餘/ })).toBeVisible();
  },
);

When(
  '{string} 打開 {string} 的說明',
  async ({ world }: { world: FrontendWorld }, userName: string, item: string) => {
    const page = await world.pageFor(userName);
    await page.getByRole('button', { name: new RegExp(`${item}怎麼算`) }).click();
  },
);

Then(
  '說明顯示 {string}',
  async ({ world }: { world: FrontendWorld }, explanation: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.locator('.info-tip-body').filter({ hasText: explanation })).toBeVisible();
  },
);

// 每天可花 =（budget.remaining − monthPendingTotal）÷ 本月含今天剩餘天數，捨去小數，下限 0。
Then(
  '總覽顯示每天可花 {amount}',
  async ({ world }: { world: FrontendWorld }, amount: number) => {
    const page = await world.pageFor(world.currentUserName!);
    const daily = page.locator('.budget-daily').filter({ hasText: '每天可花' });
    await expect(daily).toBeVisible();
    await expect(daily.locator('strong')).toHaveText(`$${new Intl.NumberFormat('zh-TW').format(amount)}`);
    const month = new URL(page.url()).searchParams.get('month');
    const overview = await world.api<{
      month: string;
      budget: { remaining: number | null };
      actionItems: { monthPendingTotal: number };
      debtSummary: { asOf: string };
    }>('GET', '/overview', month ? { query: { month } } : {}, world.currentUserName!);
    assert.equal(overview.status, 200, `讀取總覽失敗（${overview.status}）`);
    const { budget, actionItems, debtSummary } = overview.body;
    const today = debtSummary.asOf;
    const lastDay = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
    const daysLeft = lastDay - Number(today.slice(8, 10)) + 1;
    assert.ok(budget.remaining !== null, '總覽沒有預算剩餘，不應顯示每天可花');
    assert.equal(Math.max(0, Math.floor((budget.remaining - actionItems.monthPendingTotal) / daysLeft)), amount, '每天可花與權威狀態不符');
  },
);

Then(
  '總覽沒有每天可花',
  async ({ world }: { world: FrontendWorld }) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.getByRole('region', { name: '支出與預算', exact: true })).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByText('每天可花')).toHaveCount(0);
  },
);

// T448 `"{使用者}" 把總覽切換到 {月份}`
// 依目前顯示月份透過上一月按鈕逐月切換，並等待每次摘要 API 更新。
When(
  '{string} 把總覽切換到 {month}',
  async ({ world }: { world: FrontendWorld }, userName: string, targetMonth: string) => {
    const page = await world.pageFor(userName);
    const overviewPage = new OverviewPage(page);
    const monthText = overviewPage.currentMonthDescription;
    await expect(monthText).toHaveText(/^\d{4} 年 \d{1,2} 月$/);
    const currentText = await monthText.textContent();
    const currentMatch = currentText?.match(/(\d{4}) 年 (\d{1,2}) 月/);
    assert.ok(currentMatch, `無法從總覽標題讀取目前月份：「${currentText}」`);

    const currentIndex = Number(currentMatch[1]) * 12 + Number(currentMatch[2]) - 1;
    const targetMatch = targetMonth.match(/^(\d{4})-(\d{2})$/);
    assert.ok(targetMatch, `目標月份格式不正確：「${targetMonth}」`);
    const targetIndex = Number(targetMatch[1]) * 12 + Number(targetMatch[2]) - 1;
    assert.ok(targetIndex <= currentIndex, `只能用上一月切換：${targetMonth} 晚於目前月份`);

    for (let index = currentIndex; index > targetIndex; index -= 1) {
      const responsePromise = page.waitForResponse((response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === '/api/v1/overview',
      );
      await overviewPage.previousMonthButton.click();
      const response = await responsePromise;
      assert.equal(response.status(), 200,
        `切換總覽月份失敗（${response.status()}）`);
      const actualMonth = new URL(response.url()).searchParams.get('month');
      const expectedIndex = index - 1;
      const expectedMonth = `${Math.floor(expectedIndex / 12)}-${String((expectedIndex % 12) + 1).padStart(2, '0')}`;
      assert.equal(actualMonth, expectedMonth,
        `點選上一月後應載入 ${expectedMonth}，實際載入 ${actualMonth}`);
      await settle(page);
    }

    await expect(monthText).toHaveText(`${targetMatch[1]} 年 ${Number(targetMatch[2])} 月`);
  },
);

// T451 `"{使用者}" 搜尋 "{關鍵字}"`
// 在所有紀錄頁的搜尋框輸入關鍵字並送出，等待列表完成更新。
When(
  '{string} 搜尋 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, keyword: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await expect(page.getByRole('heading', { name: '所有紀錄', exact: true })).toBeVisible();

    const search = page.getByRole('searchbox');
    await search.fill(keyword);
    await search.press('Enter');
    await expect(search).toHaveValue(keyword);
    await settle(page);
  },
);

// T455 `Then: 總覽標題顯示 "{月份文字}"`
// 確認總覽畫面標示所選月份，且權威 API 狀態指出這不是本月。
Then(
  '總覽標題顯示 {string}',
  async ({ world }: { world: FrontendWorld }, monthLabel: string) => {
    const match = monthLabel.match(/^(\d{4}) 年 (\d{1,2}) 月$/);
    assert.ok(match, `總覽月份文字格式錯誤：「${monthLabel}」`);
    const monthNumber = Number(match[2]);
    assert.ok(monthNumber >= 1 && monthNumber <= 12,
      `總覽月份文字超出範圍：「${monthLabel}」`);
    const month = `${match[1]}-${String(monthNumber).padStart(2, '0')}`;

    await expect(world.page.locator('.page-heading h1')).toContainText(monthLabel);

    const overview = await world.api<{ isCurrentMonth?: boolean }>(
      'GET', '/overview', { query: { month } },
    );
    assert.equal(overview.status, 200,
      `讀取 ${month} 總覽權威狀態失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
    assert.equal(overview.body.isCurrentMonth, false,
      `${month} 總覽權威狀態應標示非本月`);
  },
);

// T456 `總覽出現 "{按鈕}"`
// 非本月總覽應提供可見且可操作的返回本月按鈕。
Then(
  '總覽出現 {string}',
  async ({ world }: { world: FrontendWorld }, buttonName: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const button = page.getByRole('button', { name: buttonName, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await button.click({ trial: true });
  },
);

// T450 `"{使用者}" 篩選類型 "{類型}"、付款來源 "{付款來源}"`
// 在所有紀錄篩選列選擇類型與付款來源，等待列表 API 與畫面更新。
When(
  /^"([^\"]+)" 篩選類型 "([^\"]+)"、付款來源 "([^\"]+)"$/,
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    kind: string,
    paymentSource: string,
  ) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const typeFilter = page.locator('#record-type');
    const sourceFilter = page.locator('#record-source');
    await expect(typeFilter).toBeVisible();
    await expect(sourceFilter).toBeVisible();

    const recordsResponsePromise = page.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === '/api/v1/records',
    );
    await typeFilter.click();
    await page.getByRole('option', { name: kind, exact: true }).click();
    await sourceFilter.click();
    await page.getByRole('option', { name: paymentSource, exact: true }).click();
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `套用類型「${kind}」與付款來源「${paymentSource}」篩選失敗（${recordsResponse.status()}）`);
    await settle(page);
  },
);

// T020 `"{使用者}" 篩選類型 "{類型}"`
// 在所有紀錄篩選列只選擇類型（收入／支出／往來），等待帶該 recordType 的 GET /records 回應與畫面更新。
// 句尾錨定在類型的右引號，不會吃到 `篩選類型 "{類型}"、付款來源 "{付款來源}"`。
const RECORD_TYPE_FILTER_VALUES: Record<string, string> = { 收入: 'income', 支出: 'expense', 往來: 'debt' };
When(
  /^"([^"]+)" 篩選類型 "([^"]+)"$/,
  async ({ world }: { world: FrontendWorld }, userName: string, kind: string) => {
    const recordType = RECORD_TYPE_FILTER_VALUES[kind];
    assert.ok(recordType, `類型只能是收入、支出或往來，實際為「${kind}」`);
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const typeFilter = page.locator('#record-type');
    await expect(typeFilter).toBeVisible();

    const recordsResponsePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' &&
        url.pathname === '/api/v1/records' &&
        url.searchParams.get('recordType') === recordType;
    });
    await typeFilter.click();
    await page.getByRole('option', { name: kind, exact: true }).click();
    const recordsResponse = await recordsResponsePromise;
    assert.equal(recordsResponse.status(), 200,
      `套用類型「${kind}」篩選失敗（${recordsResponse.status()}）`);
    await settle(page);
  },
);

// T458 `往來摘要不在 "{月份文字}" 的收支區塊內`
// 確認往來摘要標籤位於本月收支摘要 region 外，且其所屬區塊不標示成指定月份。
Then(
  '往來摘要不在 {string} 的收支區塊內',
  async ({ world }: { world: FrontendWorld }, monthLabel: string) => {
    const match = monthLabel.match(/^(\d{4}) 年 (\d{1,2}) 月$/);
    assert.ok(match, `往來摘要月份文字格式錯誤：「${monthLabel}」`);
    const monthNumber = Number(match[2]);
    assert.ok(monthNumber >= 1 && monthNumber <= 12,
      `往來摘要月份文字超出範圍：「${monthLabel}」`);

    const page = await world.pageFor(world.currentUserName!);
    const main = page.getByRole('main');
    const incomeExpenseRegion = main.getByRole('region', { name: '本月收支摘要', exact: true });
    const debtRegion = main.getByRole('region', { name: '往來摘要', exact: true });
    await expect(debtRegion).toHaveCount(1);
    await expect(debtRegion).toBeVisible();
    await expect(incomeExpenseRegion.getByRole('region', { name: '往來摘要', exact: true })).toHaveCount(0);
    await expect(debtRegion).not.toContainText(monthLabel);

    for (const labelText of ['待收回', '待歸還']) {
      const label = debtRegion.getByText(labelText, { exact: true });
      await expect(label).toBeVisible();
      await expect(incomeExpenseRegion.getByText(labelText, { exact: true })).toHaveCount(0);
    }
  },
);

// T460 `列表包含 {項目清單} 與借給 "{對象}" 的 {金額}`
// 核對所有紀錄收支列與借出往來列，並以 records/debts API 確認資料權威狀態。
Then(
  /^列表包含 (.+) 與借給 "([^"]+)" 的 ([\d,]+)$/,
  async ({ world }: { world: FrontendWorld }, listText: string, counterpartyName: string, amountText: string) => {
    const userName = world.currentUserName!;
    const page = await world.pageFor(userName);
    const expectedTitles = [...listText.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
    assert.ok(expectedTitles.length > 0, '列表收支項目清單不可為空');
    const amount = Number(amountText.replaceAll(',', ''));
    assert.ok(Number.isSafeInteger(amount) && amount > 0, `借出金額無效：「${amountText}」`);

    const month = new URL(page.url()).searchParams.get('month');
    assert.ok(month, `所有紀錄網址缺少 month 查詢參數：${page.url()}`);
    const [records, debts] = await Promise.all([
      world.api<{ items?: Array<{ transaction?: { title?: string } }> }>(
        'GET', '/records', { query: { month } }, userName,
      ),
      world.api<{
        receivable?: { items?: Array<{ debtId?: string; direction?: string; originalAmount?: number; counterparty?: { name?: string } }> };
        payable?: { items?: Array<{ debtId?: string; direction?: string; originalAmount?: number; counterparty?: { name?: string } }> };
      }>(
        'GET', '/debts', {}, userName,
      ),
    ]);
    assert.equal(records.status, 200,
      `讀取 ${month} 紀錄失敗（${records.status}）：${JSON.stringify(records.body)}`);
    assert.equal(debts.status, 200,
      `讀取往來資料失敗（${debts.status}）：${JSON.stringify(debts.body)}`);
    const actualTitles = (records.body.items ?? []).map((item) => item.transaction?.title).filter(Boolean);
    for (const title of expectedTitles) {
      assert.ok(actualTitles.includes(title), `GET /records 缺少「${title}」`);
      await expect(page.locator('.record-row').filter({ hasText: title })).toHaveCount(1);
      await expect(page.locator('.record-row').filter({ hasText: title })).toBeVisible();
    }
    const debt = (debts.body.receivable?.items ?? []).find((item) =>
      item.direction === 'lent' && item.counterparty?.name === counterpartyName && item.originalAmount === amount,
    );
    assert.ok(debt, `GET /debts 缺少借給「${counterpartyName}」${amount} 元的往來`);
    await expect(page.locator('.record-list')).toContainText(counterpartyName);
    await expect(page.locator('.record-list')).toContainText(`$${new Intl.NumberFormat('zh-TW').format(amount)}`);
  },
);

const REFUND_ROW_PREFIX = '退款・';

// T461 `列表只列出 {項目清單}`（002-calendar-view T010 對齊）
// 驗證所有紀錄頁恰好列出指定項目，且畫面列與 GET /records 權威結果一致；
// 項目寫作 "退款・{原消費項目}" 時，對應 recordType = refund 的列（名稱取 refund.transactionTitle）。
Then(
  /^列表只列出 (.+)$/,
  async ({ world }: { world: FrontendWorld }, itemList: string) => {
    const expectedItems = [...itemList.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    assert.ok(expectedItems.length > 0, `項目清單至少需要一個雙引號項目：「${itemList}」`);
    assert.equal(itemList.replace(/"[^"]+"/g, '').replaceAll('、', '').trim(), '',
      `項目清單格式錯誤：「${itemList}」`);
    assert.equal(new Set(expectedItems).size, expectedItems.length,
      `項目清單不可重複：「${itemList}」`);

    const page = await world.pageFor(world.currentUserName!);
    const pageUrl = new URL(page.url());
    assert.equal(pageUrl.pathname, PAGE_PATHS['所有紀錄'],
      `列表項目斷言應在所有紀錄頁執行，實際網址：${page.url()}`);

    const query = Object.fromEntries(pageUrl.searchParams.entries());
    const response = await world.api<{
      items?: Array<{
        recordType?: string;
        transaction?: { title?: string } | null;
        refund?: { transactionTitle?: string } | null;
      }>;
    }>('GET', '/records', { query });
    assert.equal(response.status, 200,
      `讀取所有紀錄權威狀態失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const authoritativeItems = (response.body.items ?? []).map((item) => {
      if (item.recordType === 'refund') {
        const originalTitle = item.refund?.transactionTitle;
        assert.ok(originalTitle, `GET /records 的退款列缺少原消費項目：${JSON.stringify(item)}`);
        return `${REFUND_ROW_PREFIX}${originalTitle}`;
      }
      return item.transaction?.title ?? '';
    });
    assert.deepEqual([...authoritativeItems].sort(), [...expectedItems].sort(),
      `GET /records 項目應恰為 ${expectedItems.join('、')}，實際為 ${authoritativeItems.join('、')}`);

    const recordsPage = new RecordsPage(page);
    for (const item of expectedItems.filter((name) => name.startsWith(REFUND_ROW_PREFIX))) {
      await expect(recordsPage.refundRow(item.slice(REFUND_ROW_PREFIX.length), page.locator('.records-panel')),
        `列表應有退款列「${item}」`).toBeVisible();
    }

    const rows = page.locator('.records-panel .record-row');
    await expect(rows).toHaveCount(expectedItems.length);
    const visibleItems: string[] = [];
    for (const row of await rows.all()) {
      const title = (await row.locator('.record-main > strong').textContent())?.trim();
      assert.ok(title, '所有紀錄列缺少項目名稱');
      visibleItems.push(title);
      await expect(row.locator('.record-main > strong')).toBeVisible();
    }
    assert.deepEqual([...visibleItems].sort(), [...expectedItems].sort(),
      `畫面列表項目應恰為 ${expectedItems.join('、')}，實際為 ${visibleItems.join('、')}`);
  },
);

// T462 `合計列顯示 "{合計}"`
// 驗證所有紀錄合計列文字，並確認支出與收入數字和 GET /records totals 相同。
Then(
  '合計列顯示 {string}',
  async ({ world }: { world: FrontendWorld }, totalText: string) => {
    const match = totalText.match(/^支出 \$([\d,]+)｜收入 \$([\d,]+)$/);
    assert.ok(match, `合計格式應為「支出 $數字｜收入 $數字」：${totalText}`);
    const expectedExpense = Number(match[1]!.replaceAll(',', ''));
    const expectedIncome = Number(match[2]!.replaceAll(',', ''));
    assert.ok(Number.isSafeInteger(expectedExpense) && expectedExpense >= 0,
      `支出合計不是有效的非負整數：${match[1]}`);
    assert.ok(Number.isSafeInteger(expectedIncome) && expectedIncome >= 0,
      `收入合計不是有效的非負整數：${match[2]}`);

    const page = await world.pageFor(world.currentUserName!);
    const pageUrl = new URL(page.url());
    assert.equal(pageUrl.pathname, PAGE_PATHS['所有紀錄'],
      `合計列斷言應在所有紀錄頁執行，實際網址：${page.url()}`);
    const month = pageUrl.searchParams.get('month');
    assert.ok(month, `所有紀錄網址缺少 month 查詢參數：${page.url()}`);

    const response = await world.api<{
      totals?: { expense?: number; income?: number };
    }>('GET', '/records', { query: Object.fromEntries(pageUrl.searchParams.entries()) });
    assert.equal(response.status, 200,
      `讀取 ${month} 紀錄合計失敗（${response.status}）：${JSON.stringify(response.body)}`);
    assert.equal(response.body.totals?.expense, expectedExpense,
      `GET /records 支出合計不符：預期 ${expectedExpense}，實際 ${response.body.totals?.expense}`);
    assert.equal(response.body.totals?.income, expectedIncome,
      `GET /records 收入合計不符：預期 ${expectedIncome}，實際 ${response.body.totals?.income}`);

    await expect(page.getByText(totalText, { exact: true })).toBeVisible();
  },
);

// T469 `總覽顯示還能花 {剩餘}`
// 確認預算環中間標題為「還能花」、數字不帶 NT$，並與 GET /overview 的 budget.remaining 權威狀態一致。
Then(
  '總覽顯示還能花 {amount}',
  async ({ world }: { world: FrontendWorld }, expectedRemaining: number) => {
    assert.ok(Number.isSafeInteger(expectedRemaining),
      `預期還能花必須是安全整數，實際為 ${expectedRemaining}`);

    const userName = world.currentUserName!;
    const page = await world.pageFor(userName);
    assert.equal(new URL(page.url()).pathname, PAGE_PATHS['總覽'],
      `還能花斷言應在總覽頁執行，實際網址：${page.url()}`);

    const overview = await world.api<{
      budget?: { remaining?: number | null };
    }>('GET', '/overview', {}, userName);
    assert.equal(overview.status, 200,
      `讀取總覽預算權威狀態失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
    assert.equal(overview.body.budget?.remaining, expectedRemaining,
      `GET /overview budget.remaining 預期為 ${expectedRemaining}，實際為 ${overview.body.budget?.remaining}`);

    const remainingFigure = page.locator('.budget-figure-remaining');
    await expect(remainingFigure.getByRole('heading')).toHaveText(expectedRemaining < 0 ? '超支' : '還能花');
    await expect(remainingFigure.locator('.budget-remaining-value')).toHaveText(`$${new Intl.NumberFormat('zh-TW').format(Math.abs(expectedRemaining))}`);
  },
);

// 003 T009 `總覽顯示超支 {超支}`
// 預算區塊標題為「超支」、金額與滿格超支進度條；權威狀態 GET /overview 的 budget.remaining = −超支。
Then(
  '總覽顯示超支 {amount}',
  async ({ world }: { world: FrontendWorld }, overspent: number) => {
    assert.ok(Number.isSafeInteger(overspent) && overspent > 0, `超支金額必須是正整數，實際為 ${overspent}`);
    const userName = world.currentUserName!;
    const page = await world.pageFor(userName);
    assert.equal(new URL(page.url()).pathname, PAGE_PATHS['總覽'], `超支斷言應在總覽頁執行，實際網址：${page.url()}`);

    const overview = await world.api<{ budget?: { remaining?: number | null } }>('GET', '/overview', {}, userName);
    assert.equal(overview.status, 200, `讀取總覽預算權威狀態失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
    assert.equal(overview.body.budget?.remaining, -overspent,
      `GET /overview budget.remaining 預期為 ${-overspent}，實際為 ${overview.body.budget?.remaining}`);

    const remainingFigure = page.locator('.budget-figure-remaining');
    await expect(remainingFigure.getByRole('heading')).toHaveText('超支');
    await expect(remainingFigure.locator('.budget-remaining-value')).toHaveText(`$${new Intl.NumberFormat('zh-TW').format(overspent)}`);
    const progress = page.getByRole('progressbar', { name: /預算使用比例/ });
    await expect(progress).toHaveAttribute('aria-valuenow', '100');
    await expect(progress.locator('span')).toHaveClass(/over/);
    const panel = page.getByRole('region', { name: '支出與預算' });
    await expect(panel.getByText(/尚未設定/)).toHaveCount(0);
  },
);

// T468 `待處理區塊出現 "{內容}"`
// 核對近期固定扣款出現在總覽的待處理區塊，且權威 API 仍將其列為待處理、到期日相符、未算入已花。
Then(
  '待處理區塊出現 {string}',
  async ({ world }: { world: FrontendWorld }, content: string) => {
    const match = content.match(/^(.+) (\d{4}-\d{2}-\d{2}) ([\d,]+)$/);
    assert.ok(match, `待處理項目格式錯誤：「${content}」`);
    const [, planName, dueDate, amountText] = match;
    const amount = Number(amountText!.replaceAll(',', ''));
    assert.ok(Number.isSafeInteger(amount) && amount > 0, `固定扣款金額無效：「${amountText}」`);

    const userName = world.currentUserName!;
    const page = await world.pageFor(userName);
    const month = new URL(page.url()).searchParams.get('month');
    assert.ok(month, `總覽網址缺少 month 查詢參數：${page.url()}`);
    const response = await world.api<{
      actionItems?: { fixedPeriods?: Array<{ planName?: string; dueDate?: string; plannedAmount?: number; status?: string }> };
      totals?: { expense?: number };
    }>('GET', '/overview', { query: { month } }, userName);
    assert.equal(response.status, 200,
      `讀取 ${month} 總覽失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const period = (response.body.actionItems?.fixedPeriods ?? []).find((item) =>
      item.planName === planName && item.dueDate === dueDate && item.plannedAmount === amount,
    );
    assert.ok(period, `GET /overview actionItems.fixedPeriods 缺少「${content}」`);
    assert.equal(period.status, 'pending', `固定扣款「${content}」應保持待處理`);
    assert.equal(response.body.totals?.expense, 0,
      `待處理固定扣款不可計入本月支出，實際為 ${response.body.totals?.expense}`);

    const actionRegion = page.getByRole('region', { name: '待處理', exact: true });
    await expect(actionRegion).toBeVisible();
    const row = actionRegion.locator('.action-row').filter({ hasText: planName! });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.action-row-amount')).toHaveText(`$${new Intl.NumberFormat('zh-TW').format(amount)}`);
    await expect(row.getByRole('button', { name: '記下', exact: true })).toBeVisible();
  },
);

// T470 `總覽提示 "{提示}"，淨額顯示為 {淨額}`
// 確認退款超額提示、陶土色負淨額，並核對總覽 API 的退款超額狀態與支出淨額。
Then(
  /^總覽提示 "([^"]+)"，淨額顯示為 (.+)$/,
  async ({ world }: { world: FrontendWorld }, hint: string, netText: string) => {
    const match = netText.match(/^−([\d,]+)$/);
    assert.ok(match, `負淨額必須使用「−」表示：${netText}`);
    const expectedExpense = -Number(match[1]!.replaceAll(',', ''));
    assert.ok(Number.isSafeInteger(expectedExpense) && expectedExpense < 0,
      `淨額必須是有效負整數：${netText}`);

    const page = await world.pageFor(world.currentUserName!);
    const hintLocator = page.getByText(hint, { exact: false });
    await expect(hintLocator).toBeVisible();

    const formattedAmount = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 })
      .format(Math.abs(expectedExpense));
    // 限定在退款超額提示段落內：總覽其他區塊（如「花在哪裡」的負淨額分類）也可能出現同一金額。
    const amountLocator = hintLocator.getByText(new RegExp(`−(?:\\$)?${formattedAmount}`));
    await expect(amountLocator).toBeVisible();
    // 支出色 --color-expense（淺色 #a5481a）。
    await expect(amountLocator).toHaveCSS('color', 'rgb(165, 72, 26)');

    const month = new URL(page.url()).searchParams.get('month');
    assert.ok(month, `總覽網址缺少 month 查詢參數：${page.url()}`);
    const overview = await world.api<{
      totals?: { expense?: number; refundExceedsExpense?: boolean };
    }>('GET', '/overview', { query: { month } });
    assert.equal(overview.status, 200,
      `讀取 ${month} 總覽權威狀態失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
    assert.equal(overview.body.totals?.refundExceedsExpense, true,
      'GET /overview 應標示退款超過當月消費');
    assert.equal(overview.body.totals?.expense, expectedExpense,
      `GET /overview 支出淨額應為 ${expectedExpense}，實際為 ${overview.body.totals?.expense}`);
  },
);

// 待處理的期別第二行只寫到期狀態（逾期 N 天／今天到期／M 月 D 日），逾期不能只靠顏色表達。
Then(
  '待處理項目 {string} 標示 {string}',
  async ({ world }: { world: FrontendWorld }, itemName: string, label: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const row = page.getByRole('region', { name: '待處理', exact: true }).locator('.action-row').filter({ hasText: itemName });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.action-row-due')).toHaveText(label);
  },
);

Then(
  '待處理區塊每列的按鈕都是 {string}',
  async ({ world }: { world: FrontendWorld }, buttonName: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const rows = page.getByRole('region', { name: '待處理', exact: true }).locator('.action-row');
    const count = await rows.count();
    assert.ok(count > 0, '待處理區塊沒有任何列');
    for (let index = 0; index < count; index += 1) {
      const buttons = rows.nth(index).getByRole('button');
      await expect(buttons).toHaveCount(1);
      await expect(buttons).toHaveAccessibleName(buttonName);
    }
  },
);

// 在總覽就地確認實付金額後入帳，全程不離開總覽。
When(
  '{string} 在總覽把 {string} 以實付 {amount} 記下',
  async ({ world }: { world: FrontendWorld }, userName: string, planName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const region = page.getByRole('region', { name: '待處理', exact: true });
    const row = region.locator('.action-row').filter({ hasText: planName });
    await row.getByRole('button', { name: '記下', exact: true }).click();
    await row.getByLabel('實付金額（元）', { exact: true }).fill(String(amount));
    const posted = page.waitForResponse((response) =>
      response.request().method() === 'POST' && /\/periods\/\d+\/post$/.test(new URL(response.url()).pathname));
    await row.getByRole('button', { name: '確認入帳', exact: true }).click();
    const response = await posted;
    assert.equal(response.status(), 201, `記下失敗（${response.status()}）`);
    await settle(page);
  },
);

Then(
  '畫面停留在總覽，顯示 {string}',
  async ({ world }: { world: FrontendWorld }, message: string) => {
    const page = await world.pageFor(world.currentUserName!);
    assert.equal(new URL(page.url()).pathname, PAGE_PATHS['總覽'], `應停留在總覽，實際為 ${page.url()}`);
    await expect(page.getByRole('region', { name: '待處理', exact: true }).getByRole('status')).toHaveText(message);
  },
);

Then(
  '待處理區塊不再出現 {string}',
  async ({ world }: { world: FrontendWorld }, itemName: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.getByRole('region', { name: '待處理', exact: true }).locator('.action-row').filter({ hasText: itemName })).toHaveCount(0);
  },
);

// 只攔截下一次請求，模擬暫時無法載入。
Given(
  '下一次載入總覽會失敗',
  async ({ world }: { world: FrontendWorld }) => {
    const page = await world.pageFor(world.currentUserName!);
    await page.route('**/api/v1/overview?*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }), { times: 1 });
  },
);

When(
  '{string} 切換到上一個月但總覽載入失敗',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const failed = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/overview' && response.status() === 500);
    await new OverviewPage(page).previousMonthButton.click();
    await failed;
  },
);

Then(
  '總覽支出金額顯示 {string}',
  async ({ world }: { world: FrontendWorld }, text: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.locator('.budget-expense-value')).toHaveText(text);
  },
);

// 003 T009a `還能花下方顯示 "{文字}"`：預算環中間數字下方那一行（預算總額）。
Then(
  '還能花下方顯示 {string}',
  async ({ world }: { world: FrontendWorld }, text: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(page.locator('.budget-figure-remaining .budget-total')).toHaveText(text);
  },
);

// `總覽顯示固定要付 {合計}、還要付 {還要付}`：數字不帶 NT$，連到固定與分期，等於 GET /overview 的 commitment。
Then(
  '總覽顯示固定要付 {amount}、還要付 {amount}',
  async ({ world }: { world: FrontendWorld }, total: number, remaining: number) => {
    const userName = world.currentUserName!;
    const page = await world.pageFor(userName);
    const month = new URL(page.url()).searchParams.get('month');
    const overview = await world.api<{ commitment?: { total?: number; remaining?: number } }>(
      'GET', '/overview', month ? { query: { month } } : {}, userName);
    assert.equal(overview.status, 200, `讀取總覽失敗（${overview.status}）：${JSON.stringify(overview.body)}`);
    assert.deepEqual({ total: overview.body.commitment?.total, remaining: overview.body.commitment?.remaining }, { total, remaining }, 'commitment 與預期不符');
    const stat = page.getByRole('region', { name: '支出與預算', exact: true }).locator('.budget-commitment');
    await expect(stat).toHaveAttribute('href', '/scheduled');
    await expect(stat.locator('> span')).toHaveText('固定要付');
    await expect(stat.locator('> strong')).toHaveText(`$${new Intl.NumberFormat('zh-TW').format(total)}`);
    await expect(stat.locator('> small')).toHaveText(`還要付 $${new Intl.NumberFormat('zh-TW').format(remaining)}`);
  },
);

// `總覽沒有固定要付`
Then(
  '總覽沒有固定要付',
  async ({ world }: { world: FrontendWorld }) => {
    const userName = world.currentUserName!;
    const page = await world.pageFor(userName);
    const region = page.getByRole('region', { name: '支出與預算', exact: true });
    await expect(region).toHaveAttribute('aria-busy', 'false');
    await expect(region.locator('.budget-commitment')).toHaveCount(0);
    const overview = await world.api<{ commitment?: { total?: number } }>('GET', '/overview', {}, userName);
    assert.equal(overview.body.commitment?.total, 0, 'commitment.total 應為 0');
  },
);

Then(
  '總覽月份顯示 {string}',
  async ({ world }: { world: FrontendWorld }, label: string) => {
    const page = await world.pageFor(world.currentUserName!);
    await expect(new OverviewPage(page).currentMonthDescription).toHaveText(label);
    await expect(page.getByRole('region', { name: '支出與預算', exact: true })).toHaveAttribute('aria-busy', 'false');
  },
);

// 「回到本月」出現時不能把箭頭推走，所以滑鼠全程不移動。
When(
  '{string} 在同一位置連按兩次上一個月',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const box = await new OverviewPage(page).previousMonthButton.boundingBox();
    assert.ok(box, '找不到上一個月按鈕');
    for (let count = 0; count < 2; count += 1) {
      const response = page.waitForResponse((item) => new URL(item.url()).pathname === '/api/v1/overview');
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await response;
      await settle(page);
    }
  },
);

When(
  '{string} 重新整理頁面',
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.reload();
    await settle(page);
  },
);

// 2026-11-05 分析頁改版補上的情境。
async function openAnalysis(world: FrontendWorld, userName: string, fromMonth: string, toMonth: string) {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const analysisUrl = new URL(PAGE_PATHS['分析']!, world.baseUrl);
  analysisUrl.searchParams.set('fromMonth', fromMonth);
  analysisUrl.searchParams.set('toMonth', toMonth);
  await page.goto(analysisUrl.toString());
  await settle(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return page;
}
const sameYear = (month: string, toMonthNumber: number) => `${month.slice(0, 4)}-${String(toMonthNumber).padStart(2, '0')}`;
const comparisonTableOf = (page: Page) => page.getByRole('table', { name: '各月明細', exact: true });
const trendSummary = (page: Page) => page.getByRole('region', { name: '趨勢摘要', exact: true });
const trendSpending = (page: Page) => page.getByRole('main').getByRole('region', { name: '花在哪裡', exact: true });
// 三種依據的清單疊在同一格，只數目前看得到的那一份的頂層列。
const breakdownRows = (page: Page) => trendSpending(page).locator('.analysis-rows > li:visible');
// 金額帶 $，負數以「−」表示（A02、2026-12-13）。
const trendAmount = (text: string) => Number(text.replace(/−/g, '-').replace(/[^\d-]/g, ''));

When('{string} 開啟分析頁，範圍 {month}至 {month}', async ({ world }: { world: FrontendWorld }, userName: string, fromMonth: string, toMonth: string) => {
  await openAnalysis(world, userName, fromMonth, toMonth);
});

Then('分析頁說明統計範圍不正確，且不顯示任何數字', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.getByRole('alert').filter({ hasText: '統計範圍不正確' })).toBeVisible();
  await expect(comparisonTableOf(page)).toHaveCount(0);
});

let analysisLoadsFail = false;
When('{string} 在分析頁比較 {month}與 {int} 月，切換到 {int} 個月時載入失敗', async ({ world }: { world: FrontendWorld }, userName: string, fromMonth: string, toMonthNumber: number, presetMonths: number) => {
  const page = await openAnalysis(world, userName, fromMonth, sameYear(fromMonth, toMonthNumber));
  await expect(comparisonTableOf(page)).toBeVisible();
  analysisLoadsFail = true;
  await page.route((url) => url.pathname === '/api/v1/analysis', (route) => (analysisLoadsFail ? route.abort() : route.fallback()));
  await chooseMantineRadio(page.getByRole('radiogroup', { name: '統計範圍', exact: true }).getByRole('radio', { name: `${presetMonths} 個月`, exact: true }));
});

Then('分析頁說明目前無法載入，且不顯示任何數字', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.getByText('目前無法載入分析資料。', { exact: true })).toBeVisible();
  await expect(comparisonTableOf(page)).toHaveCount(0);
  await expect(trendSummary(page)).toHaveCount(0);
});

Then('重新載入後分析頁顯示月份比較', async ({ world }: { world: FrontendWorld }) => {
  analysisLoadsFail = false;
  await world.page.getByRole('button', { name: '重新載入', exact: true }).click();
  await expect(world.page.getByRole('group', { name: /^每月支出長條圖/ })).toBeVisible();
});

When('{string} 在分析頁比較 {month}與 {int} 月，並聚焦 {month}的長條', async ({ world }: { world: FrontendWorld }, userName: string, fromMonth: string, toMonthNumber: number, month: string) => {
  const page = await openAnalysis(world, userName, fromMonth, sameYear(fromMonth, toMonthNumber));
  await page.getByLabel(new RegExp(`^${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月：支出`)).focus();
});

Then('長條圖提示只顯示支出 {amount}', async ({ world }: { world: FrontendWorld }, expense: number) => {
  const tooltip = world.page.locator('.analysis-tooltip');
  await expect(tooltip).toHaveCount(1);
  await expect(tooltip).toContainText(`$${expense.toLocaleString('zh-TW')} 支出`);
  await expect(tooltip).not.toContainText('NT$');
  await expect(tooltip).not.toContainText('收入');
});

Then('支出結構依序顯示：', async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const page = world.page;
  const expected = table.hashes();
  const rows = breakdownRows(page);
  await expect(rows).toHaveCount(expected.length);
  for (const [index, row] of expected.entries()) {
    const text = (await rows.nth(index).innerText()).replace(/\s+/g, ' ').trim();
    assert.ok(text.includes(row['名稱']!), `第 ${index + 1} 列應為「${row['名稱']}」，實際「${text}」`);
    assert.equal(trendAmount(await rows.nth(index).locator('.analysis-row-amount').innerText()), Number(row['金額']!.replaceAll(',', '')), `「${row['名稱']}」金額不符：「${text}」`);
    assert.ok(text.includes(row['比例']!), `「${row['名稱']}」比例不符：「${text}」`);
  }
  const url = new URL(page.url());
  const analysis = await world.api<{ byCategory?: Array<{ label?: string }> }>('GET', '/analysis', { query: { fromMonth: url.searchParams.get('fromMonth')!, toMonth: url.searchParams.get('toMonth')! } }, world.currentUserName!);
  assert.deepEqual(analysis.body.byCategory?.map((item) => item.label), expected.map((row) => row['名稱']), '順序與 GET /analysis 不符');
});

When('{string} 在分析頁比較 {month}與 {int} 月，並查看付款方式', async ({ world }: { world: FrontendWorld }, userName: string, fromMonth: string, toMonthNumber: number) => {
  const page = await openAnalysis(world, userName, fromMonth, sameYear(fromMonth, toMonthNumber));
  await page.getByRole('radiogroup', { name: '支出結構依據' }).getByText('付款方式', { exact: true }).click();
});

Then('支出結構的付款方式都是中文名稱', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const url = new URL(page.url());
  const analysis = await world.api<{ byPaymentMethod?: Array<{ key?: string | null }> }>('GET', '/analysis', { query: { fromMonth: url.searchParams.get('fromMonth')!, toMonth: url.searchParams.get('toMonth')! } }, world.currentUserName!);
  const items = analysis.body.byPaymentMethod ?? [];
  assert.ok(items.length > 0, 'GET /analysis 沒有付款方式資料');
  await expect(breakdownRows(page)).toHaveCount(items.length);
  const text = await breakdownRows(page).allInnerTexts();
  assert.ok(!text.join(' ').match(/credit_card|cash|line_pay|bank_transfer/), `畫面出現付款方式代碼：${text.join('、')}`);
});

When('{string} 在分析頁比較 {month}與 {int} 月，並點選分類 {string}', async ({ world }: { world: FrontendWorld }, userName: string, fromMonth: string, toMonthNumber: number, category: string) => {
  const page = await openAnalysis(world, userName, fromMonth, sameYear(fromMonth, toMonthNumber));
  await trendSpending(page).getByRole('link', { name: category, exact: true }).click();
  await page.waitForURL((url) => url.pathname === PAGE_PATHS['所有紀錄']);
  await settle(page);
});

When('{string} 在所有紀錄篩選分類 {string}', async ({ world }: { world: FrontendWorld }, userName: string, category: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  await page.goto(`${PAGE_PATHS['所有紀錄']}?month=2026-10`);
  await settle(page);
  await page.locator('#record-category').click();
  await page.getByRole('option', { name: category, exact: true }).click();
  await settle(page);
});

Then('所有紀錄只列出 {string}，條件標籤顯示 {string}', async ({ world }: { world: FrontendWorld }, title: string, label: string) => {
  const page = world.page;
  const rows = page.locator('.records-panel .record-list .record-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(title);
  await expect(new RecordsPage(page).filterChips.filter({ hasText: label })).toHaveCount(1);
});

Then('分析頁沒有退款影響', async ({ world }: { world: FrontendWorld }) => {
  await expect(comparisonTableOf(world.page)).toBeVisible();
  await expect(world.page.getByRole('region', { name: '退款影響' })).toHaveCount(0);
  await expect(world.page.getByRole('columnheader', { name: '消費', exact: true })).toHaveCount(0);
  await expect(world.page.getByRole('columnheader', { name: '退款', exact: true })).toHaveCount(0);
});

// 2026-11-06 全站 audit 補上的情境。
// 新名稱一律建立新對象（FR-020），所以再借一次同名就是另一位。
Given(
  '{string} 在 {date} 借給另一位同名的 {string} {amount}',
  async ({ world }: { world: FrontendWorld }, userName: string, occurredOn: string, counterpartyName: string, originalAmount: number) => {
    world.currentUserName = userName;
    const before = await world.api<{ items?: Array<{ name?: string }> }>('GET', '/counterparties', {}, userName);
    assert.equal(before.status, 200, `讀取對象失敗（${before.status}）`);
    assert.ok((before.body.items ?? []).some((item) => item.name === counterpartyName), `帳上還沒有「${counterpartyName}」，不是「另一位同名」`);
    const created = await world.api<{ debtId?: string; counterparty?: { counterpartyId?: string } }>('POST', '/debts', {
      body: { counterparty: { newName: counterpartyName }, direction: 'lent', originalAmount, occurredOn },
    }, userName);
    assert.equal(created.status, 201, `建立借給另一位「${counterpartyName}」失敗（${created.status}）：${JSON.stringify(created.body)}`);
    const debtsForName = world.debts[counterpartyName] ??= {};
    let key = `lent:${occurredOn}`;
    for (let suffix = 2; key in debtsForName; suffix += 1) key = `lent:${occurredOn}#${suffix}`;
    debtsForName[key] = { id: created.body.debtId!, direction: 'lent', counterpartyId: created.body.counterparty!.counterpartyId! };
  },
);

When('{string} 移除條件標籤 {string}', async ({ world }: { world: FrontendWorld }, userName: string, label: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const chip = new RecordsPage(page).filterChips.filter({ hasText: label });
  await expect(chip).toHaveCount(1);
  await chip.getByRole('button').click();
  await expect(chip).toHaveCount(0);
  await settle(page);
});

// `所有紀錄依月份分段，由新到舊依序為：`（2026-11-08 所有紀錄改依日期由新到舊並以月份分段）
// 清單由上到下恰為表格各列；兩個以上月份時每段前有月份標題，只有一個月份時沒有。GET /records 的順序相同。
Then('所有紀錄依月份分段，由新到舊依序為：', async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const expected = table.hashes().map((row) => ({ month: row['月份']!.trim(), title: row['項目']!.trim() }));
  assert.ok(expected.length > 0, '表格至少需要一列');
  const months = new Set(expected.map((row) => row.month));
  const tokens = expected.flatMap((row, index) => [
    ...(months.size > 1 && expected[index - 1]?.month !== row.month ? [`月份：${row.month}`] : []),
    row.title,
  ]);

  const page = await world.pageFor(world.currentUserName!);
  const entries = page.locator('.records-panel .record-list').locator(':scope > .record-month-heading, :scope > .record-row');
  await expect(entries).toHaveCount(tokens.length);
  const actual = await entries.evaluateAll((elements) => elements.map((element) => element.classList.contains('record-month-heading')
    ? `月份：${element.textContent?.trim() ?? ''}`
    : element.querySelector('.record-main > strong')?.textContent?.trim() ?? ''));
  assert.deepEqual(actual, tokens, `所有紀錄的順序或月份標題不符：${actual.join('、')}`);

  const query = Object.fromEntries(new URL(page.url()).searchParams.entries());
  if (query.month === 'all') delete query.month;
  delete query.view;
  const response = await world.api<{
    items?: Array<{ transaction?: { title?: string } | null; debt?: { counterparty?: { name?: string } } | null; refund?: { transactionTitle?: string } | null }>;
  }>('GET', '/records', { query });
  assert.equal(response.status, 200, `讀取所有紀錄權威狀態失敗（${response.status}）`);
  const apiTitles = (response.body.items ?? []).map((item) => item.transaction?.title ?? item.debt?.counterparty?.name ?? (item.refund ? `退款・${item.refund.transactionTitle}` : ''));
  assert.deepEqual(apiTitles, expected.map((row) => row.title), 'GET /records 的順序與表格不符');
});

Then('所有紀錄沒有月份條件，並列出 {string}', async ({ world }: { world: FrontendWorld }, title: string) => {
  const page = world.page;
  const labels = await new RecordsPage(page).filterChipLabels();
  assert.ok(!labels.some((label) => /\d{4} 年 \d{1,2} 月/.test(label)), `不應有月份條件，實際標籤：${labels.join('、')}`);
  await expect(page.getByRole('button', { name: '月份', exact: true })).toHaveText('全部月份');
  await expect(page.locator('.records-panel .record-row').filter({ hasText: title })).toHaveCount(1);
  const records = await world.api<{ items?: Array<{ transaction?: { title?: string } }> }>('GET', '/records', {}, world.currentUserName!);
  assert.equal(records.status, 200, `讀取紀錄失敗（${records.status}）`);
  assert.ok((records.body.items ?? []).some((item) => item.transaction?.title === title), `不帶月份的 GET /records 缺少「${title}」`);
});

Then('所有紀錄的往來列顯示 {string} 與 {string}', async ({ world }: { world: FrontendWorld }, first: string, second: string) => {
  const page = world.page;
  const debtNames = page.locator('.records-panel .record-row .record-main > strong a[href^="/balances/"]');
  await expect(debtNames).toHaveCount(2);
  assert.deepEqual((await debtNames.allTextContents()).map((text) => text.trim()).sort(), [first, second].sort());
  const month = new URL(page.url()).searchParams.get('month')!;
  const records = await world.api<{ items?: Array<{ debt?: { counterparty?: { sameNameIndex?: number } } }> }>('GET', '/records', { query: { month } }, world.currentUserName!);
  assert.equal(records.status, 200, `讀取紀錄失敗（${records.status}）`);
  const indexes = (records.body.items ?? []).flatMap((item) => item.debt ? [item.debt.counterparty?.sameNameIndex] : []);
  assert.deepEqual([...indexes].sort(), [1, 2], 'GET /records 的往來對象序號應為 1 與 2');
});

// T018 `"{使用者}" 點選退款列 "{項目}"`
// 在目前的當天明細（月曆檢視時）或列表點選「退款・{項目}」列，等待原消費的明細頁載入完成。
When(
  '{string} 點選退款列 {string}',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsPage = new RecordsPage(page);
    const scope = (await recordsPage.dayDetail.isVisible()) ? recordsPage.dayDetail : undefined;
    const refundRow = recordsPage.refundRow(title, scope);
    await expect(refundRow, `${scope ? '當天明細' : '列表'}找不到「退款・${title}」列`).toHaveCount(1);
    await expect(refundRow).toBeVisible();

    const detailLoaded = page.waitForResponse((response) =>
      response.request().method() === 'GET' &&
      /^\/api\/v1\/transactions\/[^/]+$/.test(new URL(response.url()).pathname),
    );
    await refundRow.click();
    const detailResponse = await detailLoaded;
    assert.equal(detailResponse.status(), 200,
      `點選「退款・${title}」後載入原消費明細失敗（${detailResponse.status()}）`);
    await page.waitForURL((url) => /^\/records\/[^/]+$/.test(url.pathname));
    await settle(page);
  },
);

// T031 `畫面進入原消費 "{項目}" 的明細頁`
// 必查：網址為 world.transactions[項目] 的交易明細頁（/records/{transactionId}），標題顯示該項目。
Then(
  '畫面進入原消費 {string} 的明細頁',
  async ({ world }: { world: FrontendWorld }, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到原消費「${title}」的交易`);
    const page = await world.pageFor(world.currentUserName!);
    await expect(page).toHaveURL((url) => url.pathname === `/records/${transaction.id}`);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
  },
);

// 2026-11-07：頂列搜尋，從任何頁面直接找所有月份的紀錄。
When('{string} 在頂列搜尋 {string}', async ({ world }: { world: FrontendWorld }, userName: string, keyword: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const search = page.getByRole('search', { name: '搜尋紀錄' }).getByLabel('搜尋所有紀錄');
  await search.fill(keyword);
  await search.press('Enter');
  await page.waitForURL((url) => url.pathname === PAGE_PATHS['所有紀錄'] && url.searchParams.get('month') === 'all');
  await settle(page);
});

// T021 `"{使用者}" 開啟月份選單`
// 點月份切換器中間的月份按鈕（可存取名稱「月份」），等待月份選單（以該按鈕命名的 dialog）可見。
When('{string} 開啟月份選單', async ({ world }: { world: FrontendWorld }, userName: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const control = page.getByRole('group', { name: '切換月份', exact: true }).getByRole('button', { name: '月份', exact: true });
  await expect(control).toBeVisible();
  await control.click();
  await expect(control).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('dialog', { name: '月份', exact: true })).toBeVisible();
});

// T017 `"{使用者}" 點選月曆上的 {日期}`
// 點選該日期格一次，等當天明細標題更新為該日期（例如「11 月 3 日（二）」）；點選期間不得另外送出 GET /records。
When(
  '{string} 點選月曆上的 {date}',
  async ({ world }: { world: FrontendWorld }, userName: string, date: string) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const recordsPage = new RecordsPage(page);
    const cell = recordsPage.dayCell(date);
    await expect(cell).toHaveCount(1);

    const [year, month, day] = date.split('-').map(Number);
    const weekday = '日一二三四五六'[new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay()];
    const expectedTitle = `${month} 月 ${day} 日（${weekday}）`;

    const recordsRequests: string[] = [];
    const onRequest = (request: { method(): string; url(): string }) => {
      if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1/records') {
        recordsRequests.push(request.url());
      }
    };
    page.on('request', onRequest);
    try {
      await cell.click();
      await expect(recordsPage.dayDetailHeading).toHaveText(expectedTitle);
      await settle(page);
    } finally {
      page.off('request', onRequest);
    }
    assert.deepEqual(recordsRequests, [],
      `點選月曆上的 ${date} 不應另外送出 GET /records，實際送出：${recordsRequests.join('、')}`);
  },
);

// T029 `選取的日期為 {日期}，當天明細標題為 "{標題}"`
// 只有該日期格 aria-pressed = true（月曆內其他日期格都不是）；當天明細標題文字與 DSL 一致。
Then(
  '選取的日期為 {date}，當天明細標題為 {string}',
  async ({ world }: { world: FrontendWorld }, date: string, title: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);
    const cell = recordsPage.dayCell(date);
    await expect(cell).toHaveCount(1);
    await expect(cell).toHaveAttribute('aria-pressed', 'true');

    const pressedCells = recordsPage.dayCells.and(page.locator('[aria-pressed="true"]'));
    // 目標格已確認為 pressed，總數為 1 即代表其他日期格都未被選取。
    await expect(pressedCells, `月曆上應只有 ${date} 被選取`).toHaveCount(1);

    await expect(recordsPage.dayDetail).toBeVisible();
    await expect(recordsPage.dayDetailHeading).toHaveText(title);
  },
);

// T035 `當天明細位於月曆下方`
// 必查：當天明細的 bounding box 頂端大於等於月曆群組的底緣（容許 0.5px 的次像素誤差）。
Then('當天明細位於月曆下方', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName!);
  const recordsPage = new RecordsPage(page);
  const calendar = recordsPage.anyCalendar;
  await expect(calendar).toHaveCount(1);
  await expect(calendar).toBeVisible();
  await expect(recordsPage.dayDetail).toBeVisible();
  await settle(page);

  await expect(async () => {
    const calendarBox = await calendar.boundingBox();
    const detailBox = await recordsPage.dayDetail.boundingBox();
    assert.ok(calendarBox, '月曆沒有可量測的版面位置');
    assert.ok(detailBox, '當天明細沒有可量測的版面位置');
    const calendarBottom = calendarBox.y + calendarBox.height;
    assert.ok(detailBox.y >= calendarBottom - 0.5,
      `當天明細頂端（${detailBox.y}px）應不高於月曆底緣（${calendarBottom}px）`);
  }).toPass({ timeout: 5_000 });
});

// T019 `"{使用者}" 篩選分類 "{分類}"`
// 在目前所有紀錄（列表或月曆）的篩選列選擇分類，等待帶 categoryId 的 GET /records 回應完成、畫面更新。
When('{string} 篩選分類 {string}', async ({ world }: { world: FrontendWorld }, userName: string, category: string) => {
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const categoryFilter = page.locator('#record-category');
  await expect(categoryFilter).toBeVisible();
  const recordsResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname === '/api/v1/records' && Boolean(url.searchParams.get('categoryId'));
  });
  await categoryFilter.click();
  await page.getByRole('option', { name: category, exact: true }).click();
  const response = await recordsResponse;
  assert.equal(response.status(), 200, `套用分類「${category}」篩選失敗（${response.status()}）`);
  await settle(page);
});

// T024 `{日期} 的日期格支出顯示 "{文字}"`
// 必查：該日期格的支出行（日期之後的第一行）文字一致，且文字寬度不超過格寬（未被截斷）。
// 權威狀態：頁面最後一次 GET /records 的 days 該日 expense 依「k」規則格式化後加「−」等於文字（為負時以「+」顯示絕對值）。
Then(
  '{date} 的日期格支出顯示 {string}',
  async ({ world }: { world: FrontendWorld }, date: string, text: string) => {
    const page = await world.pageFor(world.currentUserName!);
    const recordsPage = new RecordsPage(page);
    await settle(page);

    const observed = apiResponses(page).filter((response) =>
      response.method === 'GET' && new URL(response.url).pathname === '/api/v1/records',
    ).at(-1);
    assert.ok(observed, '尚未觀察到頁面的 GET /records 回應');
    assert.equal(observed.status, 200, `頁面最後一次 GET /records 失敗（${observed.status}）`);
    assert.equal(new URL(observed.url).searchParams.get('month'), date.slice(0, 7),
      `頁面最後一次 GET /records 應帶 ${date.slice(0, 7)} 的 month`);
    const days = (observed.body as { days?: Array<{ date: string; expense: number; income: number }> | null }).days;
    assert.ok(Array.isArray(days), 'GET /records 的 days 不應為 null');
    const day: { date: string; expense: number; income: number } | undefined = days.find((item) => item.date === date);
    assert.ok(day && day.expense !== 0, `GET /records 的 days 缺少 ${date} 的支出`);
    const authoritativeText = `${day.expense > 0 ? '−' : '+'}${calendarCellAmount(day.expense)}`;
    assert.equal(authoritativeText, text,
      `${date} 的 days.expense = ${day.expense}，依「k」規則應顯示「${authoritativeText}」`);

    // 必查：日期格內由上而下為日期、支出、收入；支出行為日期之後的第一行。
    const cell = recordsPage.dayCell(date);
    await expect(cell).toHaveCount(1);
    await expect(cell).toBeVisible();
    // 取格內有文字的末端元素（不依賴 DOM 層級）：第一個是日期，第二個是支出行。
    await expect.poll(() => cell.evaluate((button) => {
      const leaves = [...button.querySelectorAll('*')].filter((element) =>
        element.children.length === 0 && (element.textContent ?? '').trim() !== '');
      return (leaves[1]?.textContent ?? '').trim();
    }), `${date} 日期格的支出行應為「${text}」`).toBe(text);

    const fit = await cell.evaluate((button) => {
      const leaves = [...button.querySelectorAll('*')].filter((element) =>
        element.children.length === 0 && (element.textContent ?? '').trim() !== '');
      const line = leaves[1]!;
      const range = document.createRange();
      range.selectNodeContents(line);
      const textRect = range.getBoundingClientRect();
      const cellRect = button.getBoundingClientRect();
      return {
        textWidth: textRect.width,
        cellWidth: button.clientWidth,
        insideCell: textRect.left >= cellRect.left - 0.5 && textRect.right <= cellRect.right + 0.5,
        lineOverflow: line.clientWidth > 0 && line.scrollWidth > line.clientWidth,
      };
    });
    assert.ok(fit.textWidth <= fit.cellWidth && fit.insideCell && !fit.lineOverflow,
      `${date} 的日期格支出「${text}」被截斷：文字寬 ${fit.textWidth}px，格寬 ${fit.cellWidth}px`);
  },
);

// T023 `月曆日期格如下：`
// 逐格比對該月日期格的支出行、收入行文字；表格未列的日期格只能有日期。
// 權威狀態：以頁面最後一次 GET /records 的條件重新查詢，days 換算成格內文字後須與表格一致
// （支出前加「−」，支出為負時以「+」顯示絕對值，收入前加「+」，一萬以上以千為單位寫成 k）。
Then('月曆日期格如下：', async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  type CellTexts = { expense: string; income: string };

  const rows = table.hashes();
  assert.ok(rows.length > 0, '月曆日期格 DataTable 至少需要一列');
  const page = await world.pageFor(world.currentUserName!);
  const recordsPage = new RecordsPage(page);
  await settle(page);

  const observed = apiResponses(page).filter((response) =>
    response.method === 'GET' && new URL(response.url).pathname === '/api/v1/records').at(-1);
  assert.ok(observed, '尚未觀察到頁面送出的 GET /records');
  const query = Object.fromEntries(new URL(observed.url).searchParams.entries());
  delete query.cursor;
  const month = query.month;
  assert.ok(month && /^\d{4}-\d{2}$/.test(month), `月曆的 GET /records 應帶 month：${observed.url}`);
  const [year, monthNumber] = month.split('-').map(Number) as [number, number];
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const monthDates = Array.from({ length: daysInMonth }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);

  const expected = new Map<string, CellTexts>(monthDates.map((date) => [date, { expense: '', income: '' }]));
  const listed = new Set<string>();
  for (const row of rows) {
    const unknownColumns = Object.keys(row).filter((key) => !['日期', '支出', '收入'].includes(key));
    assert.deepEqual(unknownColumns, [], `月曆日期格 DataTable 有不支援的欄位：${unknownColumns.join('、')}`);
    const date = row['日期']?.trim() ?? '';
    assert.ok(expected.has(date), `日期「${date}」不是 ${month} 內的日期`);
    assert.ok(!listed.has(date), `日期「${date}」重複列出`);
    listed.add(date);
    expected.set(date, { expense: row['支出']?.trim() ?? '', income: row['收入']?.trim() ?? '' });
  }

  const response = await world.api<{
    days?: Array<{ date?: string; expense?: number; income?: number }> | null;
  }>('GET', '/records', { query });
  assert.equal(response.status, 200,
    `讀取 ${month} 每日收支失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const days = response.body.days;
  assert.ok(Array.isArray(days), `GET /records 以 ${month} 查詢時 days 不應為 null`);
  const authoritative = new Map<string, CellTexts>(monthDates.map((date) => [date, { expense: '', income: '' }]));
  for (const day of days) {
    assert.ok(day.date && authoritative.has(day.date), `GET /records days 出現 ${month} 以外的日期：${day.date}`);
    const expense = day.expense ?? 0;
    const income = day.income ?? 0;
    authoritative.set(day.date, {
      expense: expense > 0 ? `−${calendarCellAmount(expense)}` : expense < 0 ? `+${calendarCellAmount(expense)}` : '',
      income: income > 0 ? `+${calendarCellAmount(income)}` : '',
    });
  }
  assert.deepEqual(Object.fromEntries(authoritative), Object.fromEntries(expected),
    `GET /records days 換算的日期格文字與 DataTable 不一致`);

  await expect(recordsPage.calendar(month)).toBeVisible();
  await expect(recordsPage.dayCells).toHaveCount(daysInMonth);
  await expect(async () => {
    const actual = new Map<string, CellTexts>();
    for (const cell of await recordsPage.dayCells.all()) {
      const label = (await cell.getAttribute('aria-label')) ?? '';
      const nameMatch = label.match(/^(\d{1,2})月(\d{1,2})日，(.*)$/);
      assert.ok(nameMatch, `日期格可存取名稱格式不符：「${label}」`);
      assert.equal(Number(nameMatch[1]), monthNumber, `日期格「${label}」不屬於 ${month}`);
      const date = `${month}-${nameMatch[2]!.padStart(2, '0')}`;
      const lines = (await cell.innerText()).split('\n').map((line) => line.trim()).filter(Boolean);
      assert.equal(Number(lines[0]), Number(nameMatch[2]), `日期格「${label}」第一行應為日期，實際為「${lines[0]}」`);
      const amounts = lines.slice(1);
      assert.ok(amounts.length <= 2, `日期格「${label}」最多只有支出與收入兩行，實際為 ${amounts.join('／')}`);
      let texts: CellTexts = { expense: '', income: '' };
      if (amounts.length === 2) {
        texts = { expense: amounts[0]!, income: amounts[1]! };
      } else if (amounts.length === 1) {
        // 只有一行時：不帶「+」必為支出；帶「+」時依可存取名稱判斷是收入或退款多於支出。
        const line = amounts[0]!;
        const parts = nameMatch[3]!.split('，');
        const mentionsIncome = parts.some((part) => part.startsWith('收入'));
        const mentionsExpense = parts.some((part) => part.includes('支出'));
        if (!line.startsWith('+') || (mentionsExpense && !mentionsIncome)) texts = { expense: line, income: '' };
        else if (mentionsIncome && !mentionsExpense) texts = { expense: '', income: line };
        else assert.fail(`無法由可存取名稱「${label}」判斷「${line}」是支出行還是收入行`);
      }
      actual.set(date, texts);
    }
    assert.deepEqual(Object.fromEntries(actual), Object.fromEntries(expected), '月曆日期格的支出、收入文字與 DataTable 不一致');
  }).toPass({ timeout: 5_000 });
});

// T033 `月曆日期格都不顯示金額`
// 目前畫面上的月曆，該月每個日期格只有日期一行，沒有支出或收入行。
Then('月曆日期格都不顯示金額', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName!);
  const recordsPage = new RecordsPage(page);
  await settle(page);

  await expect(recordsPage.anyCalendar).toHaveCount(1);
  const calendarName = (await recordsPage.anyCalendar.getAttribute('aria-label')) ?? '';
  const monthMatch = calendarName.match(/^(\d{4}) 年 (\d{1,2}) 月月曆$/);
  assert.ok(monthMatch, `月曆可存取名稱格式不符：「${calendarName}」`);
  const year = Number(monthMatch[1]);
  const monthNumber = Number(monthMatch[2]);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  await expect(recordsPage.dayCells).toHaveCount(daysInMonth);

  await expect(async () => {
    const withAmounts: string[] = [];
    for (const cell of await recordsPage.dayCells.all()) {
      const label = (await cell.getAttribute('aria-label')) ?? '';
      const nameMatch = label.match(/^(\d{1,2})月(\d{1,2})日，/);
      assert.ok(nameMatch, `日期格可存取名稱格式不符：「${label}」`);
      assert.equal(Number(nameMatch[1]), monthNumber, `日期格「${label}」不屬於 ${year} 年 ${monthNumber} 月`);
      const lines = (await cell.innerText()).split('\n').map((line) => line.trim()).filter(Boolean);
      assert.equal(Number(lines[0]), Number(nameMatch[2]), `日期格「${label}」第一行應為日期，實際為「${lines[0]}」`);
      if (lines.length > 1) withAmounts.push(`${nameMatch[1]}月${nameMatch[2]}日：${lines.slice(1).join('／')}`);
    }
    assert.deepEqual(withAmounts, [], `月曆日期格不應顯示任何支出或收入行，實際有：${withAmounts.join('；')}`);
  }).toPass({ timeout: 5_000 });
});

// T034 `當天明細位於月曆右側`
// 必查：當天明細的 bounding box 左緣大於月曆右緣，兩者頂端差距小於 40px。
Then('當天明細位於月曆右側', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName!);
  const recordsPage = new RecordsPage(page);
  await expect(recordsPage.anyCalendar).toHaveCount(1);
  await expect(recordsPage.anyCalendar).toBeVisible();
  await expect(recordsPage.dayDetail).toBeVisible();
  await settle(page);

  const calendarBox = await recordsPage.anyCalendar.boundingBox();
  const detailBox = await recordsPage.dayDetail.boundingBox();
  assert.ok(calendarBox, '取不到月曆的 bounding box');
  assert.ok(detailBox, '取不到當天明細的 bounding box');
  const calendarRight = calendarBox.x + calendarBox.width;
  assert.ok(detailBox.x > calendarRight,
    `當天明細左緣（${detailBox.x}）應大於月曆右緣（${calendarRight}）`);
  const topGap = Math.abs(detailBox.y - calendarBox.y);
  assert.ok(topGap < 40,
    `當天明細與月曆的頂端差距應小於 40px，實際為 ${topGap}px（明細 ${detailBox.y}、月曆 ${calendarBox.y}）`);
});

// T037 `"{項目}" 列顯示已退款 {金額}`
// 必查：列表中該項目（原消費列，不是「退款・{項目}」列）顯示「已退款 ${金額}」。
// 權威狀態：以目前頁面條件查 GET /records，該交易的 refundedTotal 一致。
Then(
  '{string} 列顯示已退款 {amount}',
  async ({ world }: { world: FrontendWorld }, title: string, refundedTotal: number) => {
    assert.ok(Number.isSafeInteger(refundedTotal) && refundedTotal > 0,
      `已退款金額必須是正整數，實際為 ${refundedTotal}`);
    const userName = world.currentUserName!;
    const page = await world.pageFor(userName);
    const pageUrl = new URL(page.url());
    assert.equal(pageUrl.pathname, PAGE_PATHS['所有紀錄'],
      `已退款說明斷言應在所有紀錄頁執行，實際網址：${page.url()}`);

    const query = Object.fromEntries(pageUrl.searchParams.entries());
    const response = await world.api<{
      items?: Array<{
        recordType?: string;
        transaction?: { transactionId?: string; title?: string; refundedTotal?: number } | null;
      }>;
    }>('GET', '/records', { query }, userName);
    assert.equal(response.status, 200,
      `讀取所有紀錄權威狀態失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const matches = (response.body.items ?? []).filter((item) =>
      item.recordType !== 'refund' && item.recordType !== 'debt' && item.transaction?.title === title);
    assert.equal(matches.length, 1, `GET /records 應恰有一筆「${title}」收支，實際 ${matches.length} 筆`);
    const transaction = matches[0]!.transaction!;
    const known = world.transactions[title]?.id;
    if (known) assert.equal(transaction.transactionId, known, `GET /records 的「${title}」不是情境建立的那筆交易`);
    assert.equal(transaction.refundedTotal, refundedTotal,
      `GET /records「${title}」的 refundedTotal 應為 ${refundedTotal}，實際為 ${transaction.refundedTotal}`);

    // 以名稱完全相同的連結定位原消費列，排除名稱為「退款・{項目}」的退款列。
    const row = page.locator('.records-panel .record-row')
      .filter({ has: page.locator('.record-main > strong').getByRole('link', { name: title, exact: true }) });
    await expect(row, `列表應恰有一列「${title}」`).toHaveCount(1);
    await expect(row).toBeVisible();
    const amountText = new Intl.NumberFormat('zh-TW').format(refundedTotal);
    await expect(row.locator('.record-main'),
      `「${title}」列應顯示「已退款 $${amountText}」`).toContainText(new RegExp(`已退款 \\$${amountText}(?![\\d,])`));
  },
);

// T036 `月曆沒有水平捲動，日期格金額完整顯示`
// 必查：document.documentElement.scrollWidth 不大於視窗寬度；
// 每個日期格的金額文字（日期之後的支出行、收入行）scrollWidth 不大於自身 clientWidth。
Then('月曆沒有水平捲動，日期格金額完整顯示', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName!);
  const recordsPage = new RecordsPage(page);
  await expect(recordsPage.anyCalendar).toHaveCount(1);
  await expect(recordsPage.anyCalendar).toBeVisible();
  await expect(recordsPage.dayCells.first()).toBeVisible();
  await settle(page);

  const widths = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  assert.ok(widths.scrollWidth <= widths.viewportWidth,
    `頁面有水平捲動：documentElement.scrollWidth=${widths.scrollWidth}，視窗寬度=${widths.viewportWidth}`);

  const lines = await recordsPage.dayCells.evaluateAll((cells) => cells.flatMap((cell) => {
    const cellRect = cell.getBoundingClientRect();
    // 格內由上而下為日期、支出、收入；第一個子元素是日期，其後是金額行。
    return [...cell.children].slice(1)
      .filter((line) => (line.textContent ?? '').trim() !== '')
      .map((line) => {
        const range = document.createRange();
        range.selectNodeContents(line);
        const textRect = range.getBoundingClientRect();
        return {
          label: cell.getAttribute('aria-label') ?? '',
          text: (line.textContent ?? '').trim(),
          scrollWidth: line.scrollWidth,
          clientWidth: line.clientWidth,
          // 行內元素的 clientWidth 為 0，另以文字範圍是否落在格內防止空轉通過。
          insideCell: textRect.left >= cellRect.left - 0.5 && textRect.right <= cellRect.right + 0.5,
        };
      });
  }));
  assert.ok(lines.length > 0, '月曆日期格沒有任何金額文字可供檢查');
  const clipped = lines.filter((line) => line.scrollWidth > line.clientWidth || !line.insideCell);
  assert.deepEqual(clipped, [],
    `日期格金額未完整顯示：${clipped.map((line) =>
      `「${line.label}」的「${line.text}」（scrollWidth=${line.scrollWidth}、clientWidth=${line.clientWidth}）`).join('；')}`);
});

// T030 `當天明細如下：`
// 必查：當天明細的列與表格逐列一致（順序不拘，列數相同），比對列名稱與列上顯示的金額文字。
// 權威狀態：頁面最後一次 GET /records 的 items 中，選取日期的收支（transactionDate）、往來（occurredOn）與退款（refundDate）恰為表格項目。
Then('當天明細如下：', async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const expected = table.hashes().map((row) => ({ title: (row['項目'] ?? '').trim(), amount: (row['金額'] ?? '').trim() }));
  assert.ok(expected.length > 0 && expected.every((row) => row.title && row.amount), '當天明細表格的「項目」「金額」都必填');
  const page = await world.pageFor(world.currentUserName!);
  const recordsPage = new RecordsPage(page);
  await settle(page);

  const selected = recordsPage.dayCells.and(page.locator('[aria-pressed="true"]'));
  await expect(selected, '月曆上應恰有一個選取的日期格').toHaveCount(1);
  const label = (await selected.getAttribute('aria-label')) ?? '';
  const matched = label.match(/^(\d{1,2})月(\d{1,2})日/);
  assert.ok(matched, `選取日期格的可存取名稱格式不符：${label}`);
  const month = new URL(page.url()).searchParams.get('month') ?? '';
  assert.match(month, /^\d{4}-\d{2}$/, `網址缺少單一月份：${page.url()}`);
  assert.equal(Number(month.slice(5)), Number(matched[1]), `選取日期「${label}」不在網址的月份 ${month}`);
  const date = `${month}-${matched[2]!.padStart(2, '0')}`;

  const rows = recordsPage.dayDetail.locator('.record-row');
  await expect(rows, `${date} 的當天明細應有 ${expected.length} 列`).toHaveCount(expected.length);
  const actual = await rows.evaluateAll((elements) => elements.map((element) => ({
    title: element.querySelector('.record-main > strong')?.textContent?.trim() ?? '',
    amount: element.querySelector('.record-amount')?.textContent?.trim() ?? '',
  })));
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);
  assert.deepEqual([...actual].sort(byTitle), [...expected].sort(byTitle), `${date} 的當天明細與表格不符`);

  type RecordItem = {
    recordType?: string;
    transaction?: { title?: string; transactionDate?: string } | null;
    debt?: { occurredOn?: string; counterparty?: { name?: string; sameNameIndex?: number } } | null;
    refund?: { refundDate?: string; transactionTitle?: string } | null;
  };
  const observed = apiResponses(page).filter((response) =>
    response.method === 'GET' && new URL(response.url).pathname === '/api/v1/records').at(-1);
  assert.ok(observed, '尚未觀察到頁面送出 GET /records');
  assert.equal(observed.status, 200, `最後一次 GET /records 失敗（${observed.status}）`);
  const items = ((observed.body as { items?: RecordItem[] } | undefined)?.items) ?? [];
  const authority = items.flatMap((item) => {
    if (item.recordType === 'refund') return item.refund?.refundDate === date ? [`退款・${item.refund.transactionTitle}`] : [];
    if (item.recordType === 'debt') {
      if (item.debt?.occurredOn !== date) return [];
      const index = item.debt.counterparty?.sameNameIndex ?? 1;
      return [index > 1 ? `${item.debt.counterparty?.name}（第 ${index} 位）` : `${item.debt.counterparty?.name}`];
    }
    return item.transaction?.transactionDate === date ? [`${item.transaction.title}`] : [];
  });
  assert.deepEqual([...authority].sort(), expected.map((row) => row.title).sort(),
    `GET /records 中 ${date} 的收支、往來與退款和表格不符`);
});

// T032 `記帳表單的日期為 {日期}`
// 必查：記帳面板可見，送出用的日期為該日期，畫面上的日期欄位或日期摘要也顯示該日期（「11 月 6 日」）。
// 不該發生：日期仍是預設的今天（送出值必須等於指定日期）。
Then('記帳表單的日期為 {date}', async ({ world }: { world: FrontendWorld }, date: string) => {
  const page = await world.pageFor(world.currentUserName!);
  const sheet = page.getByRole('dialog', { name: '記一筆', exact: true });
  await expect(sheet, '記帳面板應已開啟').toBeVisible();
  await expect(sheet.locator('input[name="transactionDate"]'), '記帳面板送出的日期應為指定日期').toHaveValue(date);
  const summaryText = `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`;
  const fieldText = `${Number(date.slice(0, 4))}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
  await expect.poll(async () => sheet.evaluate((element, texts) => {
    const shown = (element as HTMLElement).innerText.includes(texts.summaryText);
    const fieldValues = [...element.querySelectorAll('input, button')].map((node) =>
      (node instanceof HTMLInputElement ? node.value : node.textContent ?? '').trim());
    return shown || fieldValues.includes(texts.fieldText);
  }, { summaryText, fieldText }), `記帳面板應顯示日期「${summaryText}」`).toBe(true);
});

// 2026-11-08 重新走查補充（R05、R06）。
Given('{string} 在 {string} 的備註寫 {string}', async ({ world }: { world: FrontendWorld }, userName: string, title: string, note: string) => {
  const records = await world.api<{ items?: Array<{ transaction?: { transactionId: string; title: string } | null }> }>('GET', '/records', { query: { q: title } }, userName);
  assert.equal(records.status, 200, `搜尋「${title}」失敗（${records.status}）`);
  const transactionId = records.body.items?.find((item) => item.transaction?.title === title)?.transaction?.transactionId;
  assert.ok(transactionId, `找不到支出「${title}」`);
  const current = await world.api<{ version: number }>('GET', `/transactions/${transactionId}`, {}, userName);
  const updated = await world.api<{ note?: string | null }>('PATCH', `/transactions/${transactionId}`, { body: { note }, headers: { 'if-match': String(current.body.version) } }, userName);
  assert.equal(updated.status, 200, `更新「${title}」備註失敗（${updated.status}）：${JSON.stringify(updated.body)}`);
  assert.equal(updated.body.note, note);
});

Then('月份比較只畫支出長條', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const columns = page.locator('.analysis-chart-column');
  await expect(columns.first()).toBeVisible();
  const count = await columns.count();
  await expect(page.locator('.analysis-chart-column .analysis-bar-expense')).toHaveCount(count);
  await expect(page.locator('.analysis-chart-column .analysis-bar-income')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '收入', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

When('{string} 打開月份比較的 {string}', async ({ world }: { world: FrontendWorld }, userName: string, label: string) => {
  const page = await world.pageFor(userName);
  const toggle = page.getByRole('button', { name: label, exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
});

Then('月份比較同時畫出支出與收入長條', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const count = await page.locator('.analysis-chart-column').count();
  await expect(page.locator('.analysis-chart-column .analysis-bar-expense')).toHaveCount(count);
  await expect(page.locator('.analysis-chart-column .analysis-bar-income')).toHaveCount(count);
  await expect(page.getByRole('button', { name: '收入', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

// ───────────── 商家（總覽與查詢/dsl.md「商家」） ─────────────

// 有商家的收支列，標題與連結文字寫成「商家・項目」（2026-12-13，取代「那一列顯示商家」）。
const expectedRecordTitle = (title: string, merchant?: string | null) => {
  const shop = merchant?.trim();
  return !shop || shop.toLowerCase() === title.trim().toLowerCase() ? title : `${shop}・${title}`;
};

// 以 world.transactions[項目] 的交易識別找到該列的明細連結（連結 href 為 /records/{id}，可帶 returnTo）。
const recordLinkOf = (scope: Locator, transactionId: string) => scope.locator(`a[href^="/records/${transactionId}"]`);

async function listedMerchant(world: FrontendWorld, title: string) {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  const detail = await world.api<{ title: string; merchant?: string | null }>('GET', `/transactions/${transaction.id}`);
  assert.equal(detail.status, 200, `讀取「${title}」失敗（${detail.status}）`);
  return { id: transaction.id, title: detail.body.title, merchant: detail.body.merchant ?? null };
}

Then('所有紀錄中 {string} 那一列的標題是 {string}', async ({ world }: { world: FrontendWorld }, title: string, expected: string) => {
  const page = world.page;
  const { id } = await listedMerchant(world, title);
  const link = recordLinkOf(page.locator('.records-panel'), id);
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText(expected);
  await expect(link).toHaveAccessibleName(expected);
  const records = await world.api<{ items: Array<{ transaction?: { transactionId: string; title: string; merchant?: string | null } | null }> }>('GET', '/records', { query: { q: title } });
  const listed = records.body.items.find((item) => item.transaction?.transactionId === id);
  assert.ok(listed?.transaction, `GET /records 找不到「${title}」`);
  assert.equal(expectedRecordTitle(listed.transaction.title, listed.transaction.merchant), expected, 'GET /records 的項目與商家組不出畫面上的標題');
});

Then('所有紀錄中 {string} 那一列的說明只有分類 {string}', async ({ world }: { world: FrontendWorld }, title: string, category: string) => {
  const page = world.page;
  const { id } = await listedMerchant(world, title);
  const row = page.locator('.records-panel article.record-row').filter({ has: page.locator(`a[href^="/records/${id}"]`) });
  await expect(row).toHaveCount(1);
  await expect(row.locator('.record-meta > span').first()).toHaveText(category);
});

Then('當天明細中 {string} 那一列的標題是 {string}', async ({ world }: { world: FrontendWorld }, title: string, expected: string) => {
  const page = world.page;
  const { id, title: storedTitle, merchant } = await listedMerchant(world, title);
  const link = recordLinkOf(new RecordsPage(page).dayDetail, id);
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText(expected);
  assert.equal(expectedRecordTitle(storedTitle, merchant), expected, '交易的項目與商家組不出畫面上的標題');
});

Then('總覽的最近的紀錄中 {string} 那一列的標題是 {string}', async ({ world }: { world: FrontendWorld }, title: string, expected: string) => {
  const page = world.page;
  const panel = page.locator('.recent-panel');
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.locator('.record-main > strong').allTextContents().then((texts) => texts.filter((text) => text.trim() === expected).length),
    `最近的紀錄應恰有一列標題為「${expected}」`).toBe(1);
  const month = new URL(page.url()).searchParams.get('month') ?? '2026-11';
  const overview = await world.api<{ recentTransactions: Array<{ title: string; merchant?: string | null }> }>('GET', '/overview', { query: { month } });
  assert.equal(overview.status, 200, `讀取總覽失敗（${overview.status}）`);
  const listed = overview.body.recentTransactions.find((item) => item.title === title);
  assert.ok(listed, `GET /overview 的最近紀錄沒有「${title}」`);
  assert.equal(expectedRecordTitle(listed.title, listed.merchant), expected, 'GET /overview 的項目與商家組不出畫面上的標題');
});

// ───────────── 捷徑交易來源（總覽與查詢/dsl.md「捷徑交易來源句型（F06）」） ─────────────

const RECORD_CHANNEL_FILTER_VALUES: Record<string, string> = { 'iPhone 捷徑': 'shortcut', 網站: 'web' };
When('{string} 篩選來源 {string}', async ({ world }: { world: FrontendWorld }, userName: string, source: string) => {
  const channel = RECORD_CHANNEL_FILTER_VALUES[source];
  assert.ok(channel, `來源只能是 iPhone 捷徑或網站，實際為「${source}」`);
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const filter = page.locator('#record-channel');
  await expect(filter).toBeVisible();
  const recordsResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' && url.pathname === '/api/v1/records' && url.searchParams.get('channel') === channel;
  });
  await filter.click();
  await page.getByRole('option', { name: source, exact: true }).click();
  assert.equal((await recordsResponse).status(), 200, `套用記帳來源「${source}」篩選失敗`);
  await settle(page);
  await expect.poll(() => new URL(page.url()).searchParams.get('channel')).toBe(channel);
});

const recordRowOf = (page: Page, title: string) => page.locator('.records-panel article.record-row').filter({ has: page.getByRole('link', { name: title, exact: true }) });

async function channelOf(world: FrontendWorld, title: string) {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易`);
  const detail = await world.api<{ channel?: string }>('GET', `/transactions/${transaction.id}`);
  assert.equal(detail.status, 200, `讀取「${title}」失敗（${detail.status}）`);
  return detail.body.channel;
}

Then('{string} 列有 {string} 標記', async ({ world }: { world: FrontendWorld }, title: string, mark: string) => {
  const page = world.page;
  const row = recordRowOf(page, title);
  await expect(row).toHaveCount(1);
  const tag = row.locator('.record-meta .record-source');
  await expect(tag).toBeVisible();
  await expect(tag).toHaveText(`來源 ${mark}`);
  await expect(tag.locator('.visually-hidden')).toHaveText('來源');
  assert.equal(await channelOf(world, title), 'shortcut', `「${title}」的 channel 應為 shortcut`);
});

Then('{string} 列沒有來源標記', async ({ world }: { world: FrontendWorld }, title: string) => {
  const row = recordRowOf(world.page, title);
  await expect(row).toHaveCount(1);
  await expect(row.locator('.record-source')).toHaveCount(0);
  assert.notEqual(await channelOf(world, title), 'shortcut', `「${title}」的 channel 不應為 shortcut`);
});

Then('所有紀錄說明 {string}', async ({ world }: { world: FrontendWorld }, note: string) => {
  await expect(world.page.locator('.records-panel').getByText(note, { exact: true })).toBeVisible();
});

// ── 所有紀錄日期標題與金額句型（2026-11-22） ──

// 依畫面順序讀出所有紀錄列表的日期標題：日期文字與合計文字（沒有合計時為空字串）。
async function recordDayHeadings(page: Page) {
  const headings = page.locator('.records-panel .record-list > .record-day-heading');
  await headings.first().waitFor({ state: 'visible' });
  return headings.evaluateAll((elements) => elements.map((element) => ({
    date: element.firstElementChild?.textContent?.trim() ?? '',
    total: [...element.querySelectorAll('.record-day-total > span')].map((span) => span.textContent?.trim() ?? '').join(' '),
  })));
}

Then('所有紀錄的日期標題依序為：', async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const page = await world.pageFor(world.currentUserName!);
  const expected = table.hashes().map((row) => ({ date: row['日期']!.trim(), total: row['合計']!.trim() }));
  await expect.poll(() => recordDayHeadings(page)).toEqual(expected);
  // 權威狀態：合計等於 GET /records?month= 的 days。
  const month = new URL(page.url()).searchParams.get('month');
  assert.ok(month, `所有紀錄網址缺少 month：${page.url()}`);
  const response = await world.api<{ days?: Array<{ date: string; expense: number; income: number }> | null }>(
    'GET', '/records', { query: { month } }, world.currentUserName!);
  assert.equal(response.status, 200, `讀取所有紀錄失敗（${response.status}）`);
  const days = response.body.days ?? [];
  for (const row of expected) {
    const match = row.date.match(/^(\d+) 月 (\d+) 日/);
    assert.ok(match, `日期格式錯誤：「${row.date}」`);
    const date: string = `${month.slice(0, 4)}-${match[1]!.padStart(2, '0')}-${match[2]!.padStart(2, '0')}`;
    const day: { date: string; expense: number; income: number } | undefined = days.find((item) => item.date === date);
    assert.ok(day, `GET /records days 缺少 ${date}`);
    const parts: string[] = [day.expense > 0 ? `$${day.expense.toLocaleString('en-US')}` : '', day.income > 0 ? `+$${day.income.toLocaleString('en-US')}` : ''].filter(Boolean);
    assert.equal(parts.join(' '), row.total, `${date} 的合計與 GET /records days 不符`);
  }
});

Then('所有紀錄的日期標題都沒有合計', async ({ world }: { world: FrontendWorld }) => {
  const page = await world.pageFor(world.currentUserName!);
  const headings = await recordDayHeadings(page);
  assert.ok(headings.length > 0, '列表沒有日期標題');
  for (const heading of headings) assert.equal(heading.total, '', `「${heading.date}」不應顯示合計`);
  await expect(page.locator('.record-day-total')).toHaveCount(0);
  assert.equal(new URL(page.url()).searchParams.get('month'), 'all', `應在全部月份：${page.url()}`);
  const response = await world.api<{ days?: unknown }>('GET', '/records', {}, world.currentUserName!);
  assert.equal(response.status, 200, `讀取所有紀錄失敗（${response.status}）`);
  assert.equal(response.body.days, null, '看全部月份時 GET /records 不應提供 days');
});

Then('所有紀錄的列金額如下：', async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const page = await world.pageFor(world.currentUserName!);
  for (const row of table.hashes()) {
    const title = row['項目']!.trim();
    const style = row['樣式']!.trim();
    assert.ok(style === '支出' || style === '收入', `不支援的樣式：「${style}」`);
    const item = page.locator('.records-panel .record-row').filter({ has: page.getByRole('link', { name: title, exact: true }) });
    await expect(item).toHaveCount(1);
    const amount = item.locator('.record-amount');
    await expect(amount).toHaveText(row['金額']!.trim());
    await expect(amount).toHaveClass(new RegExp(`\\b${style === '支出' ? 'expense' : 'income'}\\b`));
  }
});


// ── A02 精簡分析頁（趨勢）──────────────────────────────────────────────

const trendApi = async (world: FrontendWorld) => {
  const url = new URL(world.page.url());
  const fromMonth = url.searchParams.get('fromMonth');
  const toMonth = url.searchParams.get('toMonth');
  const response = await world.api<{
    totals: { expense: number; income: number; net: number };
    monthly: Array<{ month: string; expense: number; income: number; net: number }>;
  }>('GET', '/analysis', { query: fromMonth && toMonth ? { fromMonth, toMonth } : {} }, world.currentUserName!);
  assert.equal(response.status, 200, `讀取趨勢權威資料失敗（${response.status}）`);
  return response.body;
};

// `分析頁的統計範圍顯示 "{範圍}"`：趨勢的頁面標題就是範圍，頁首沒有另一行說明句。
Then('分析頁的統計範圍顯示 {string}', async ({ world }: { world: FrontendWorld }, label: string) => {
  const page = world.page;
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(label);
  await expect(page.getByText('已記帳收支', { exact: false })).toHaveCount(0);
});

// `分析頁的支出說明為 "{說明}"`：點支出旁的 ⓘ。
Then('分析頁的支出說明為 {string}', async ({ world }: { world: FrontendWorld }, text: string) => {
  const page = world.page;
  await page.getByRole('main').getByRole('button', { name: '支出的說明', exact: true }).click();
  await expect(page.locator('.info-tip-body').filter({ hasText: text })).toBeVisible();
  await page.keyboard.press('Escape');
});

// `趨勢摘要顯示支出 {支出}、每月平均 {平均}、收入 {收入}、結餘 {結餘}`
Then('趨勢摘要顯示支出 {amount}、每月平均 {amount}、收入 {amount}、結餘 {word}', async ({ world }: { world: FrontendWorld }, expense: number, average: number, income: number, net: string) => {
  const region = trendSummary(world.page);
  await expect(region.locator('.analysis-hero-value')).toHaveText(`$${expense.toLocaleString('en-US')}`);
  const stats = Object.fromEntries(await region.locator('.analysis-trend-stats > div').evaluateAll((items) => items.map((item) => [item.querySelector('dt')?.textContent?.trim() ?? '', item.querySelector('dd')?.textContent?.trim() ?? ''])));
  assert.deepEqual(stats, { 每月平均: `$${average.toLocaleString('en-US')}`, 收入: `$${income.toLocaleString('en-US')}`, 結餘: net.replace('-', '−').replace(/^([+−]?)/, '$1$$') }, '趨勢摘要數字不符');
  assert.ok(!(await region.innerText()).includes('NT$'), '趨勢摘要不應帶 NT$');
  const body = await trendApi(world);
  assert.equal(body.totals.expense, expense, '範圍支出與 GET /analysis 不符');
  assert.equal(Math.round(body.totals.expense / body.monthly.length), average, '每月平均應為範圍支出除以月數');
  assert.equal(body.totals.income, income, '收入與 GET /analysis 不符');
});

// `長條圖在 {金額} 畫出平均線`
Then('長條圖在 {amount} 畫出平均線', async ({ world }: { world: FrontendWorld }, amount: number) => {
  await expect(world.page.getByRole('img', { name: `平均 $${amount.toLocaleString('en-US')}`, exact: true })).toHaveCount(1);
});

// `分析頁的各月明細如下：`：月份、支出、收入、結餘四欄，沒有最高支出分類。
Then('分析頁的各月明細如下：', async ({ world }: { world: FrontendWorld }, table: DataTable) => {
  const page = world.page;
  const details = comparisonTableOf(page);
  await expect(details).toBeVisible();
  assert.deepEqual((await details.getByRole('columnheader').allTextContents()).map((text) => text.trim()), ['月份', '支出', '收入', '結餘'], '各月明細的欄位不符');
  const rows = await details.locator('tbody tr').evaluateAll((items) => items.map((item) => [...item.querySelectorAll('td')].map((cell) => cell.textContent?.trim() ?? '')));
  const expected = table.hashes().map((row) => [row['月份']!, row['支出']!, row['收入']!, row['結餘']!].map((value) => value.trim()));
  assert.deepEqual(rows, expected, '各月明細各列不符');
  const body = await trendApi(world);
  assert.deepEqual(body.monthly.map((month) => [month.expense, month.income, month.net]), expected.map(([, expense, income, net]) => [trendAmount(expense!), trendAmount(income!), trendAmount(net!)]), '各月明細與 GET /analysis 不符');
});

// `各月明細是收合的`（手機）
Then('各月明細是收合的', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.getByRole('button', { name: '各月明細', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(comparisonTableOf(page)).toHaveCount(0);
});

// `分析頁看不到起始月份與結束月份`：範圍只有 3／6／12 個月與自訂。
Then('分析頁看不到起始月份與結束月份', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.getByRole('textbox', { name: '起始月份' }).or(page.getByRole('button', { name: '起始月份' }))).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '結束月份' }).or(page.getByRole('button', { name: '結束月份' }))).toHaveCount(0);
  const options = page.getByRole('radiogroup', { name: '統計範圍', exact: true }).getByRole('radio');
  // 選項名稱取關聯 label 的文字（Mantine Chip 的 radio 是 input，文字在 label）；沒有 label 時用自身文字。
  const names = await options.evaluateAll((elements) => elements.map((element) => ((element as HTMLInputElement).labels?.[0] ?? element).textContent ?? ''));
  assert.deepEqual(names.map((text) => text.trim()), ['3 個月', '6 個月', '12 個月', '自訂']);
});

// `分析頁的起始月份為 {起月}、結束月份為 {迄月}`
Then('分析頁的起始月份為 {month}、結束月份為 {month}', async ({ world }: { world: FrontendWorld }, fromMonth: string, toMonth: string) => {
  const page = world.page;
  const label = (month: string) => `${month.slice(0, 4)}年${Number(month.slice(5))}月`;
  for (const [name, month] of [['起始月份', fromMonth], ['結束月份', toMonth]] as const) {
    const picker = page.getByRole('main').getByLabel(name, { exact: true }).first();
    await expect(picker).toBeVisible();
    await expect(picker).toHaveText(label(month));
  }
  await expect(page.getByRole('radio', { name: '自訂', exact: true })).toBeChecked();
});

// `長條圖的 {月份} 標示為 "{文字}"`
Then('長條圖的 {month}標示為 {string}', async ({ world }: { world: FrontendWorld }, month: string, text: string) => {
  const column = world.page.getByLabel(new RegExp(`^${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月：支出`));
  await expect(column).toHaveCount(1);
  await expect(column).toHaveAttribute('aria-label', new RegExp(text));
  await expect(column).toHaveAttribute('data-unfinished', 'true');
});

// `分析頁不顯示比上月多或少的結論`
Then('分析頁不顯示比上月多或少的結論', async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  await expect(page.getByRole('main').getByText(/比上月(多|少)/)).toHaveCount(0);
  const analysis = apiResponses(page).filter((response) => new URL(response.url).pathname === '/api/v1/analysis').at(-1);
  assert.ok((analysis?.body as { asOf?: string } | undefined)?.asOf, '趨勢回應應帶伺服器的今天 asOf');
});
