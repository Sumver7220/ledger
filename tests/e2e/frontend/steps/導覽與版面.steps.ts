// 權威 DSL：specs/truth/features/frontend/導覽與版面/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { Given, Then, When } from "../support/fixtures";
import { PAGE_PATHS } from "../pages";
import { NarrowLayoutPage } from "../pages/narrow-layout.page";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

const lostResponseMessages = new WeakMap<FrontendWorld, string>();

// T312 `底部導覽依序為 "{順序}"`
// 驗證底部導覽項目恰好符合指定順序，且導覽固定貼齊視窗底部。
Then(
  "底部導覽依序為 {string}",
  async ({ world }: { world: FrontendWorld }, order: string) => {
    const page = world.page;
    const navigation = page.getByRole("navigation", { name: "主要導覽" });
    const expectedItems = order.split("｜").map((item) => item.trim());
    const controls = navigation.locator("a, button");

    assert.ok(expectedItems.length > 0 && expectedItems.every(Boolean), `底部導覽順序格式不正確：「${order}」`);
    assert.equal(await controls.count(), expectedItems.length, "底部導覽格數與預期不符");
    const actualItems = await controls.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("aria-label") ?? (element as HTMLElement).innerText.trim()),
    );
    assert.deepEqual(actualItems, expectedItems, "底部導覽格子或排列順序不符");

    const geometry = await navigation.evaluate((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return { position: style.position, bottom: rect.bottom, viewportHeight: window.innerHeight };
    });
    assert.equal(geometry.position, "fixed", "底部導覽沒有固定定位");
    assert.ok(Math.abs(geometry.bottom - geometry.viewportHeight) <= 1, "底部導覽沒有貼齊視窗底部");
  },
);

// T313 `更多選單依序列出 "{項目清單}"`
// 驗證選單恰好列出預期頁面、順序與目的網址，並逐一點選確認能導向該頁。
Then(
  "更多選單依序列出 {string}",
  async ({ world }: { world: FrontendWorld }, itemList: string) => {
    const page = world.page;
    const menu = page.locator('[role="dialog"][aria-label="更多"]');
    const expectedItems = itemList.split("、").map((item) => item.trim());
    const menuPaths: Record<string, string> = {
      分析: PAGE_PATHS["分析"]!,
      預算: PAGE_PATHS["預算"]!,
      "固定與分期": PAGE_PATHS["固定與分期"]!,
      旅行: PAGE_PATHS["旅行"]!,
      帳單對帳: PAGE_PATHS["帳單對帳"]!,
      設定: PAGE_PATHS["設定"]!,
    };

    assert.ok(expectedItems.length > 0 && expectedItems.every(Boolean), `更多選單項目格式不正確：「${itemList}」`);
    await menu.waitFor({ state: "visible" });
    const links = menu.getByRole("link");
    assert.equal(await links.count(), expectedItems.length, "更多選單項目數量與預期不符");
    const actualItems = await links.allTextContents();
    assert.deepEqual(actualItems.map((item) => item.trim()), expectedItems, "更多選單項目或排列順序不符");

    const returnUrl = page.url();
    for (const item of expectedItems) {
      const path = menuPaths[item];
      assert.ok(path, `「${item}」不是已定義的更多選單頁面`);
      const link = menu.getByRole("link", { name: item, exact: true });
      assert.equal(await link.getAttribute("href"), path, `「${item}」導向網址不符`);
      await link.click();
      await page.waitForURL((url) => url.pathname === path);
      await page.goto(returnUrl);
      await page.getByRole("navigation", { name: "主要導覽" }).getByRole("button", { name: "更多", exact: true }).click();
      await page.getByRole("heading", { name: "更多", exact: true }).waitFor({ state: "visible" });
    }
  },
);

// T314 `畫面開啟記帳表單，且仍停留在 "{頁面}"`
// 確認新增表單顯示時網址與頁面標題仍屬於原頁，沒有發生頁面導覽。
Then(
  "畫面開啟記帳表單，且仍停留在 {string}",
  async ({ world }: { world: FrontendWorld }, pageName: string) => {
    const page = world.page;
    const path = PAGE_PATHS[pageName];
    assert.ok(path, `「${pageName}」不是已定義的頁面`);

    await page.locator('[aria-label="記一筆"]').waitFor({ state: "visible" });
    assert.equal(new URL(page.url()).pathname, path, "開啟記帳表單時已離開原頁");
    await page.getByRole("heading", { level: 1, name: pageName }).waitFor({ state: "visible" });
  },
);

// T315 `記帳表單目前的類型為 "{類型}"`
// 確認指定類型分頁已選取，且該類型對應的金額欄位可見。
Then(
  "記帳表單目前的類型為 {string}",
  async ({ world }: { world: FrontendWorld }, type: string) => {
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });

    const typeTab = form.getByRole("tab", { name: type, exact: true });
    await typeTab.waitFor({ state: "visible" });
    assert.equal(await typeTab.getAttribute("aria-selected"), "true", `記帳表單目前選取的類型不是「${type}」`);

    const amountLabel = type === "代墊" ? "付款合計（元）" : "金額（元）";
    const amountField = form.getByLabel(amountLabel, { exact: true });
    await amountField.waitFor({ state: "visible" });
  },
);

// T316 `記帳表單可切換的類型為 "{類型清單}"`
// 確認表單類型分頁恰好依序符合清單，且每個分頁都可操作。
Then(
  "記帳表單可切換的類型為 {string}",
  async ({ world }: { world: FrontendWorld }, typeList: string) => {
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    const expectedTypes = typeList.split("、").map((type) => type.trim());

    await form.waitFor({ state: "visible" });
    assert.ok(expectedTypes.length > 0 && expectedTypes.every(Boolean), `記帳表單類型格式不正確：「${typeList}」`);

    const tabs = form.getByRole("tab");
    assert.equal(await tabs.count(), expectedTypes.length, "記帳表單類型分頁數量與預期不符");
    assert.deepEqual(
      (await tabs.allTextContents()).map((type) => type.trim()),
      expectedTypes,
      "記帳表單類型分頁或排列順序不符",
    );
    for (const type of expectedTypes) {
      const tab = form.getByRole("tab", { name: type, exact: true });
      await tab.waitFor({ state: "visible" });
      assert.ok(await tab.isEnabled(), `「${type}」類型分頁無法點選`);
    }
  },
);

// T317 `記帳表單依序分為 "{段落清單}" 三段`
// 驗證表單內的段落標題恰好符合預期清單及順序。
Then(
  "記帳表單依序分為 {string} 三段",
  async ({ world }: { world: FrontendWorld }, sectionList: string) => {
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    const expectedSections = sectionList.split("、").map((section) => section.trim());

    await form.waitFor({ state: "visible" });
    assert.ok(expectedSections.length === 3 && expectedSections.every(Boolean), `記帳表單段落格式不正確：「${sectionList}」`);

    const headings = form.getByRole("heading", { level: 3 });
    assert.equal(await headings.count(), expectedSections.length, "記帳表單段落標題數量與預期不符");
    assert.deepEqual(
      (await headings.allTextContents()).map((section) => section.trim()),
      expectedSections,
      "記帳表單段落標題或排列順序不符",
    );
  },
);

// T318 `"儲存" 與 "取消" 完整可見且可點選`
// 確認兩個操作按鈕完整位於 visual viewport 內，且按鈕中心的實際點擊目標仍屬於該按鈕。
Then(
  '"儲存" 與 "取消" 完整可見且可點選',
  async ({ world }: { world: FrontendWorld }) => {
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });

    for (const label of ["儲存", "取消"]) {
      const button = form.getByRole("button", { name: label, exact: true });
      assert.equal(await button.count(), 1, `記帳表單中應恰有一個「${label}」按鈕`);
      await button.waitFor({ state: "visible" });
      assert.ok(await button.isEnabled(), `「${label}」按鈕不可點選`);

      const geometry = await button.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const viewport = window.visualViewport;
        const left = viewport?.offsetLeft ?? 0;
        const top = viewport?.offsetTop ?? 0;
        const right = left + (viewport?.width ?? window.innerWidth);
        const bottom = top + (viewport?.height ?? window.innerHeight);
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const target = document.elementFromPoint(x, y);

        return {
          fullyVisible: rect.width > 0 && rect.height > 0 && rect.left >= left && rect.top >= top && rect.right <= right && rect.bottom <= bottom,
          centerHitsButton: target === element || (target !== null && element.contains(target)),
        };
      });
      assert.ok(geometry.fullyVisible, `「${label}」按鈕沒有完整位於 visual viewport 內`);
      assert.ok(geometry.centerHitsButton, `「${label}」按鈕中心點沒有命中按鈕`);
    }
  },
);

// T319 `"儲存" 與 "取消" 沒有被底部導覽或螢幕鍵盤遮住`
// 確認按鈕的矩形不與固定底部導覽或模擬螢幕鍵盤區域重疊。
Then(
  '"儲存" 與 "取消" 沒有被底部導覽或螢幕鍵盤遮住',
  async ({ world }: { world: FrontendWorld }) => {
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    const navigation = page.getByRole("navigation", { name: "主要導覽" });
    await form.waitFor({ state: "visible" });
    await navigation.waitFor({ state: "visible" });

    const originalHeight = world.viewport?.height ?? page.viewportSize()?.height;
    assert.ok(originalHeight, "無法取得原始螢幕高度以定位模擬鍵盤區域");
    const regions = await page.evaluate(({ originalHeight }) => {
      const navRect = document.querySelector<HTMLElement>('nav[aria-label="主要導覽"]')?.getBoundingClientRect();
      if (!navRect) throw new Error("找不到主要底部導覽");
      return {
        navigation: { left: navRect.left, top: navRect.top, right: navRect.right, bottom: navRect.bottom },
        keyboard: { left: 0, top: window.innerHeight, right: window.innerWidth, bottom: originalHeight },
      };
    }, { originalHeight });
    const overlaps = (a: { left: number; top: number; right: number; bottom: number }, b: typeof a) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

    for (const label of ["儲存", "取消"]) {
      const button = form.getByRole("button", { name: label, exact: true });
      assert.equal(await button.count(), 1, `記帳表單中應恰有一個「${label}」按鈕`);
      const rect = await button.boundingBox();
      assert.ok(rect, `「${label}」按鈕沒有可見範圍`);
      const buttonRect = { left: rect.x, top: rect.y, right: rect.x + rect.width, bottom: rect.y + rect.height };
      assert.ok(!overlaps(buttonRect, regions.navigation), `「${label}」按鈕被底部導覽遮住`);
      assert.ok(!overlaps(buttonRect, regions.keyboard), `「${label}」按鈕被螢幕鍵盤遮住`);
    }
  },
);

// T320 `"儲存" 完整可見且可點選`
// 確認儲存鈕完整位於 visual viewport 內，且按鈕中心的實際點擊目標仍屬於該按鈕。
Then(
  '"儲存" 完整可見且可點選',
  async ({ world }: { world: FrontendWorld }) => {
    const page = world.page;
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });

    const button = form.getByRole("button", { name: "儲存", exact: true });
    assert.equal(await button.count(), 1, '記帳表單中應恰有一個「儲存」按鈕');
    await button.waitFor({ state: "visible" });
    assert.ok(await button.isEnabled(), '「儲存」按鈕不可點選');

    const geometry = await button.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const right = left + (viewport?.width ?? window.innerWidth);
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const target = document.elementFromPoint(x, y);

      return {
        fullyVisible: rect.width > 0 && rect.height > 0 && rect.left >= left && rect.top >= top && rect.right <= right && rect.bottom <= bottom,
        centerHitsButton: target === element || (target !== null && element.contains(target)),
      };
    });
    assert.ok(geometry.fullyVisible, '「儲存」按鈕沒有完整位於 visual viewport 內');
    assert.ok(geometry.centerHitsButton, '「儲存」按鈕中心點沒有命中按鈕');
  },
);

// T307 `"{使用者}" 點選底部導覽的 "{位置}"`
// 依底部導覽可存取名稱操作格子，並等待該動作開啟的選單、表單或頁面完成顯示。
When(
  "{string} 點選底部導覽的 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, position: string) => {
    const page = world.pages[(await world.user(userName)).name];
    assert.ok(page, `「${userName}」尚未開啟已登入的頁面`);

    const navigation = page.getByRole("navigation", { name: "主要導覽" });
    const linkPaths: Record<string, string> = {
      總覽: PAGE_PATHS["總覽"]!,
      紀錄: PAGE_PATHS["所有紀錄"]!,
      分析: PAGE_PATHS["分析"]!,
    };

    if (position === "＋記帳" || position === "更多") {
      await navigation.getByRole("button", { name: position, exact: true }).click();
      const targetHeading = position === "＋記帳" ? "記一筆" : "更多";
      await page.getByRole("heading", { name: targetHeading, exact: true }).waitFor({ state: "visible" });
      return;
    }

    const path = linkPaths[position];
    assert.ok(path, `「${position}」不是可支援的底部導覽位置`);
    await navigation.getByRole("link", { name: position, exact: true }).click();
    await page.waitForURL((url) => url.pathname === path);
    await settle(page);
  },
);

// T308 `"{使用者}" 把記帳表單切換為 "{類型}"`
// 點選記帳表單的類型分頁，並等待所選類型的金額欄位可見。
When(
  "{string} 把記帳表單切換為 {string}",
  async ({ world }: { world: FrontendWorld }, userName: string, type: string) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });

    const typeTab = form.getByRole("tab", { name: type, exact: true });
    await typeTab.click();

    const amountField = form.getByLabel(type === "代墊" ? "付款合計（元）" : "金額（元）", { exact: true });
    await amountField.waitFor({ state: "visible" });
  },
);

// T309 `"{使用者}" 在螢幕鍵盤開啟時捲到表單最後`
// 聚焦表單最後一個可見輸入欄，縮短視窗高度模擬鍵盤，再將表單捲到底並等待捲動穩定。
When(
  "{string} 在螢幕鍵盤開啟時捲到表單最後",
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });

    const lastInput = form.locator('input:visible, textarea:visible, select:visible').last();
    assert.ok((await lastInput.count()) > 0, "記帳表單沒有可聚焦的輸入欄");
    await lastInput.focus();

    const originalViewport = world.viewport ?? page.viewportSize();
    assert.ok(originalViewport, "無法取得目前螢幕尺寸以模擬螢幕鍵盤");
    const keyboardHeight = Math.max(1, Math.floor(originalViewport.height * 0.6));
    await page.setViewportSize({ width: originalViewport.width, height: keyboardHeight });

    await form.evaluate(async (panel) => {
      const elements = [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))];
      const scrollable = elements.find((element) => {
        const overflowY = getComputedStyle(element).overflowY;
        return element.scrollHeight > element.clientHeight && (overflowY === "auto" || overflowY === "scroll");
      });
      if (!scrollable) {
        const clipped = elements.some((element) => element.matches("input:not([type=hidden]), textarea, select, button")
          && element.getBoundingClientRect().bottom > window.innerHeight);
        if (clipped) throw new Error("記帳表單超出視窗卻無法捲動");
        return;
      }

      scrollable.scrollTo({ top: scrollable.scrollHeight, behavior: "instant" });
      await new Promise<void>((resolve) => {
        let previousTop = Number.NaN;
        let stableFrames = 0;
        const waitUntilStable = () => {
          if (scrollable.scrollTop === previousTop) stableFrames += 1;
          else stableFrames = 0;
          previousTop = scrollable.scrollTop;

          if (stableFrames >= 3) resolve();
          else requestAnimationFrame(waitUntilStable);
        };
        requestAnimationFrame(waitUntilStable);
      });
    });
  },
);

// T310 `"{使用者}" 捲到表單最後`
// 在記帳表單面板內捲到底，先記錄操作前快照並等待捲動停止。
When(
  "{string} 捲到表單最後",
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    world.beforeSnapshot = await world.snapshot(userName);
    const page = await world.pageFor(userName);
    const form = page.locator('[aria-label="記一筆"]');
    await form.waitFor({ state: "visible" });

    await form.evaluate(async (panel) => {
      const elements = [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))];
      const scrollable = elements.find((element) => {
        const overflowY = getComputedStyle(element).overflowY;
        return element.scrollHeight > element.clientHeight && (overflowY === "auto" || overflowY === "scroll");
      });
      if (!scrollable) {
        const clipped = elements.some((element) => element.matches("input:not([type=hidden]), textarea, select, button")
          && element.getBoundingClientRect().bottom > window.innerHeight);
        if (clipped) throw new Error("記帳表單超出視窗卻無法捲動");
        return;
      }

      scrollable.scrollTo({ top: scrollable.scrollHeight, behavior: "instant" });
      await new Promise<void>((resolve) => {
        let previousTop = Number.NaN;
        let stableFrames = 0;
        const waitUntilStable = () => {
          if (scrollable.scrollTop === previousTop) stableFrames += 1;
          else stableFrames = 0;
          previousTop = scrollable.scrollTop;

          if (stableFrames >= 3) resolve();
          else requestAnimationFrame(waitUntilStable);
        };
        requestAnimationFrame(waitUntilStable);
      });
    });
  },
);

// T311 `"{使用者}" 捲到列表最底部`
// 依目前頁面定位最後一筆紀錄或往來款，捲動使其進入視窗並等待位置穩定。
When(
  "{string} 捲到列表最底部",
  async ({ world }: { world: FrontendWorld }, userName: string) => {
    const page = await world.pageFor(userName);
    const layout = new NarrowLayoutPage(page);
    const lastRow = layout.rowsFor(new URL(page.url()).pathname).last();
    await lastRow.waitFor({ state: "visible" });

    await page.evaluate(async () => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      await new Promise<void>((resolve) => {
        let previousTop = Number.NaN;
        let stableFrames = 0;
        const waitUntilStable = () => {
          const top = window.scrollY;
          if (top === previousTop) stableFrames += 1;
          else stableFrames = 0;
          previousTop = top;

          if (stableFrames >= 3) resolve();
          else requestAnimationFrame(waitUntilStable);
        };
        requestAnimationFrame(waitUntilStable);
      });
    });
  },
);

// T305 `"{使用者}" 有一筆名稱長達 {字數} 個英文字元的支出`
// 依固定測試時鐘建立不含空白的長名稱支出，並回寫 world.longName 供列表版面斷言使用。
Given(
  "{string} 有一筆名稱長達 {int} 個英文字元的支出",
  async ({ world }: { world: FrontendWorld }, userName: string, characterCount: number) => {
    assert.ok(Number.isSafeInteger(characterCount) && characterCount > 0, "長名稱字數必須是正整數");
    const title = "a".repeat(characterCount);
    const settings = await world.api("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取「${userName}」記帳設定失敗：${JSON.stringify(settings.body)}`);

    const categoryId = settings.body?.defaults?.category?.categoryId;
    const paymentSourceId = settings.body?.defaults?.paymentSource?.paymentSourceId;
    assert.ok(categoryId && paymentSourceId, `「${userName}」缺少預設支出分類或付款來源`);

    const created = await world.api(
      "POST",
      "/transactions",
      {
        body: {
          kind: "expense",
          amount: 120,
          title,
          transactionDate: "2026-11-25",
          categoryId,
          paymentMethod: settings.body.defaults.paymentMethod ?? "cash",
          paymentSourceId,
        },
      },
      userName,
    );
    assert.equal(created.status, 201, `建立長名稱支出失敗（${created.status}）：${JSON.stringify(created.body)}`);

    const transactionId = created.body?.transactionId;
    assert.ok(transactionId, "建立長名稱支出後未取得 transactionId");
    world.longName = title;
    world.transactions[title] = { id: transactionId };
  },
);

// T306 `"{使用者}" 有 {收支筆數} 筆收支與 {往來筆數} 筆往來`
// 依固定測試月份逐筆建立支出，並建立數量相等的借出與借入、各自使用不同對象。
Given(
  "{string} 有 {int} 筆收支與 {int} 筆往來",
  async ({ world }: { world: FrontendWorld }, userName: string, transactionCount: number, debtCount: number) => {
    assert.ok(Number.isSafeInteger(transactionCount) && transactionCount >= 0, "收支筆數必須是非負整數");
    assert.ok(Number.isSafeInteger(debtCount) && debtCount >= 0 && debtCount % 2 === 0, "往來筆數必須是非負偶數，才能平均建立借出與借入");

    const settings = await world.api("GET", "/settings", {}, userName);
    assert.equal(settings.status, 200, `讀取「${userName}」記帳設定失敗：${JSON.stringify(settings.body)}`);
    const categoryId = settings.body?.defaults?.category?.categoryId;
    const paymentSourceId = settings.body?.defaults?.paymentSource?.paymentSourceId;
    assert.ok(categoryId && paymentSourceId, `「${userName}」缺少預設支出分類或付款來源`);

    for (let index = 0; index < transactionCount; index += 1) {
      const title = `窄螢幕收支 ${index + 1}`;
      const transactionDate = `2026-11-${String((index % 28) + 1).padStart(2, "0")}`;
      const response = await world.api(
        "POST",
        "/transactions",
        {
          body: {
            kind: "expense",
            amount: 100,
            title,
            transactionDate,
            categoryId,
            paymentMethod: settings.body.defaults.paymentMethod ?? "cash",
            paymentSourceId,
          },
        },
        userName,
      );
      assert.equal(response.status, 201, `建立「${title}」失敗（${response.status}）：${JSON.stringify(response.body)}`);
      const transactionId = response.body?.transactionId;
      assert.ok(transactionId, `建立「${title}」後未取得 transactionId`);
      world.transactions[title] = { id: transactionId };
    }

    const halfDebtCount = debtCount / 2;
    for (let index = 0; index < debtCount; index += 1) {
      const counterpartyName = `窄螢幕往來對象 ${index + 1}`;
      const direction = index < halfDebtCount ? "lent" : "borrowed";
      const response = await world.api(
        "POST",
        "/debts",
        {
          body: {
            counterparty: { newName: counterpartyName },
            direction,
            originalAmount: 500,
            occurredOn: "2026-11-25",
          },
        },
        userName,
      );
      assert.equal(response.status, 201, `建立「${counterpartyName}」往來失敗（${response.status}）：${JSON.stringify(response.body)}`);
      const debtId = response.body?.debtId;
      assert.ok(debtId, `建立「${counterpartyName}」往來後未取得 debtId`);
      world.debts[counterpartyName] = { [direction]: { id: debtId, direction } };
    }
  },
);

// T321 `頁面沒有水平捲動`
// 檢查根元素與 body 的實際捲動寬度都沒有超出各自可視寬度。
Then("頁面沒有水平捲動", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const widths = await page.evaluate(() => ({
    documentElement: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    },
    body: {
      scrollWidth: document.body.scrollWidth,
      clientWidth: document.body.clientWidth,
    },
  }));

  assert.ok(
    widths.documentElement.scrollWidth <= widths.documentElement.clientWidth,
    `頁面根元素有水平溢出：scrollWidth=${widths.documentElement.scrollWidth}, clientWidth=${widths.documentElement.clientWidth}`,
  );
  assert.ok(
    widths.body.scrollWidth <= widths.body.clientWidth,
    `頁面 body 有水平溢出：scrollWidth=${widths.body.scrollWidth}, clientWidth=${widths.body.clientWidth}`,
  );
});

// T322 `長名稱的支出在列表中換行顯示，沒有被截斷或溢出`
// 確認 Given 建立的完整長名稱出現在單筆紀錄中、實際換行，且文字沒有超出列表容器。
Then("長名稱的支出在列表中換行顯示，沒有被截斷或溢出", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const layout = new NarrowLayoutPage(page);
  const longName = world.longName;
  assert.ok(longName, "尚未建立長名稱支出，無法驗證列表換行情況");

  const list = layout.recordsList;
  await list.waitFor({ state: "visible" });
  const rows = layout.recordRows.filter({ has: page.getByText(longName, { exact: true }) });
  assert.equal(await rows.count(), 1, "列表中應恰有一筆包含長名稱支出的紀錄");

  const title = rows.locator(".record-main > strong");
  assert.equal(await title.innerText(), longName, "列表沒有完整顯示長名稱");
  const geometry = await title.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const listRect = element.closest(".record-list")?.getBoundingClientRect();
    if (!listRect) throw new Error("找不到長名稱所屬的紀錄列表容器");

    const style = getComputedStyle(element);
    const lineHeight = Number.parseFloat(style.lineHeight);
    const fontSize = Number.parseFloat(style.fontSize);
    const singleLineHeight = Number.isFinite(lineHeight) ? lineHeight : fontSize * 1.2;
    return {
      height: rect.height,
      singleLineHeight,
      right: rect.right,
      listRight: listRect.right,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    };
  });

  assert.ok(geometry.height > geometry.singleLineHeight, "長名稱沒有換行成多行");
  assert.ok(geometry.scrollWidth <= geometry.clientWidth, "長名稱文字被水平截斷或溢出");
  assert.ok(geometry.right <= geometry.listRight + 1, "長名稱超出列表容器右緣");
});

// T323 `列表每一列都顯示金額、項目或對象與狀態，並排在所屬日期標題下`
// 以頁面對應的權威 API 作為逐列期望值：所有紀錄的日期由前面最近的日期標題提供，列內不重複；
// 交易只有已對帳才標示，往來列照常標示狀態。往來款頁維持列內日期。
Then("列表每一列都顯示金額、項目或對象與狀態，並排在所屬日期標題下", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const layout = new NarrowLayoutPage(page);
  const path = new URL(page.url()).pathname;
  const formatAmount = (amount: number) => `NT$ ${amount.toLocaleString("zh-TW")}`;
  const shortDate = (date: string) => `${Number(date.slice(5, 7))} 月 ${Number(date.slice(8, 10))} 日`;

  if (path === PAGE_PATHS["所有紀錄"]) {
    const response = await world.api("GET", "/records?month=2026-11");
    assert.equal(response.status, 200, `讀取所有紀錄失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const expectedItems = response.body?.items ?? [];
    const rows = layout.recordRows;
    await rows.first().waitFor({ state: "visible" });
    assert.equal(await rows.count(), expectedItems.length, "所有紀錄畫面列數與 GET /records 不一致");

    const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
    const dayTitle = (date: string) => `${shortDate(date)}（${weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
    // 依畫面順序記下每一列前面最近的日期標題。
    const headingOfRow = await page.locator(".records-panel .record-list").evaluate((list) => {
      let heading = "";
      return [...list.children].flatMap((child) => {
        // 標題第一段是日期，後面是當日合計。
        if (child.classList.contains("record-day-heading")) { heading = child.firstElementChild?.textContent ?? ""; return []; }
        return child.classList.contains("record-row") ? [{ text: (child as HTMLElement).innerText, heading }] : [];
      });
    });
    for (const item of expectedItems) {
      const isDebt = item.recordType === "debt";
      const record = isDebt ? item.debt : item.transaction;
      assert.ok(record, `紀錄列 ${item.recordType} 缺少摘要`);
      const name = isDebt ? record.counterparty.name : record.title;
      const date = isDebt ? record.occurredOn : record.transactionDate;
      // 交易金額不寫 NT$，支出不加負號、收入加「+」；往來維持 NT$。
      const amount = isDebt ? formatAmount(record.originalAmount) : `${record.kind === "income" ? "+" : ""}${record.amount.toLocaleString("zh-TW")}`;
      const matches = headingOfRow.filter((row) => row.text.split(/\n/).some((line) => line.trim() === name) && row.text.includes(amount) && row.heading === dayTitle(date));
      assert.equal(matches.length, 1, `畫面中找不到唯一排在「${dayTitle(date)}」下的「${name}」列`);
      const text = matches[0]!.text.replace(/\s+/g, " ").trim();
      assert.ok(!text.includes(shortDate(date)), `「${name}」列不應在列內重複日期`);
      if (isDebt) {
        const status = record.status === "settled" ? "已結清" : record.overdue ? "已逾期" : "未結清";
        assert.ok(text.includes(status), `「${name}」列應顯示狀態「${status}」`);
      } else {
        assert.ok(!text.includes("未對帳"), `「${name}」列不應標示未對帳`);
        assert.equal(text.includes("已對帳"), record.reconciliationStatus === "reconciled", `「${name}」列的已對帳標示與 GET /records 不一致`);
      }
    }
    return;
  }

  assert.equal(path, PAGE_PATHS["往來款"], `目前頁面「${path}」不是所有紀錄或往來款`);
  const response = await world.api("GET", "/debts");
  assert.equal(response.status, 200, `讀取往來款失敗（${response.status}）：${JSON.stringify(response.body)}`);
  const selectedSide = page.getByRole("radio", { name: "待收回", exact: true });
  const side = (await selectedSide.isChecked()) ? "receivable" : "payable";
  const expectedItems = response.body?.[side]?.items ?? [];
  const rows = layout.debtRows;
  await rows.first().waitFor({ state: "visible" });
  assert.equal(await rows.count(), expectedItems.length, `往來款畫面列數與 GET /debts ${side} 不一致`);

  for (const debt of expectedItems) {
    const row = rows.filter({ has: page.locator(`a[href="/balances/${debt.debtId}"]`) });
    assert.equal(await row.count(), 1, `畫面中找不到唯一的往來對象「${debt.counterparty.name}」`);
    const text = (await row.innerText()).replace(/\s+/g, " ").trim();
    const status = debt.status === "settled" ? "已結清" : debt.overdue ? "已逾期" : "未結清";
    const direction = debt.managedBy === "split_payment" ? "代墊待收" : debt.managedBy === "paid_by_other" ? "代付待還" : debt.managedBy === "refund_overpaid" ? "退款待退還" : debt.direction === "lent" ? "借給別人" : "向別人借";
    assert.ok(text.includes(debt.counterparty.name), `往來列沒有顯示對象「${debt.counterparty.name}」`);
    assert.ok(text.includes(shortDate(debt.occurredOn)), `往來「${debt.counterparty.name}」列沒有顯示日期 ${debt.occurredOn}`);
    assert.ok(text.includes(formatAmount(debt.remainingAmount)), `往來「${debt.counterparty.name}」列剩餘金額與 GET /debts 不一致`);
    assert.ok(text.includes(formatAmount(debt.originalAmount)), `往來「${debt.counterparty.name}」列原始金額與 GET /debts 不一致`);
    assert.ok(text.includes(direction), `往來「${debt.counterparty.name}」列沒有顯示方向「${direction}」`);
    assert.ok(text.includes(status), `往來「${debt.counterparty.name}」列沒有顯示狀態「${status}」`);
  }
});

// T324 `列表最後一筆完整位於底部導覽上方且可以點選`
// 比對列表最後一筆的版面與權威 API 順序，並點擊該列的項目名稱進入明細。
Then("列表最後一筆完整位於底部導覽上方且可以點選", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const layout = new NarrowLayoutPage(page);
  const path = new URL(page.url()).pathname;
  const navigation = layout.mainNavigation;

  let rows;
  let expectedDetailPath: string;
  if (path === PAGE_PATHS["所有紀錄"]) {
    const response = await world.api("GET", "/records?month=2026-11");
    assert.equal(response.status, 200, `讀取所有紀錄失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const items = response.body?.items ?? [];
    assert.ok(items.length > 0, "所有紀錄列表沒有最後一筆可供驗證");
    const lastItem = items.at(-1);
    if (lastItem?.recordType === "debt") {
      assert.ok(lastItem.debt?.debtId, "GET /records 的最後一筆往來缺少 debtId");
      expectedDetailPath = `/balances/${lastItem.debt.debtId}`;
    } else {
      assert.ok(lastItem?.transaction?.transactionId, "GET /records 的最後一筆交易缺少 transactionId");
      expectedDetailPath = `/records/${lastItem.transaction.transactionId}`;
    }
    rows = layout.recordRows;
  } else {
    assert.equal(path, PAGE_PATHS["往來款"], `目前頁面「${path}」不是所有紀錄或往來款`);
    const response = await world.api("GET", "/debts");
    assert.equal(response.status, 200, `讀取往來款失敗（${response.status}）：${JSON.stringify(response.body)}`);
    const receivableOption = page.getByRole("radio", { name: "待收回", exact: true });
    const side = (await receivableOption.isChecked()) ? "receivable" : "payable";
    const items = response.body?.[side]?.items ?? [];
    assert.ok(items.length > 0, `往來款「${side}」列表沒有最後一筆可供驗證`);
    const lastDebt = items.at(-1);
    assert.ok(lastDebt?.debtId, `GET /debts ${side} 的最後一筆缺少 debtId`);
    expectedDetailPath = `/balances/${lastDebt.debtId}`;
    rows = layout.debtRows;
  }

  await rows.last().waitFor({ state: "visible" });
  const lastRow = rows.last();
  const [rowBox, navigationBox] = await Promise.all([lastRow.boundingBox(), navigation.boundingBox()]);
  assert.ok(rowBox, "找不到列表最後一筆的 bounding box");
  assert.ok(navigationBox, "找不到主要底部導覽的 bounding box");
  assert.ok(
    rowBox.y + rowBox.height <= navigationBox.y,
    `列表最後一筆底緣（${rowBox.y + rowBox.height}px）沒有完整位於底部導覽頂緣（${navigationBox.y}px）上方`,
  );

  await layout.openDetail(lastRow, expectedDetailPath);
  try {
    await page.waitForURL((url) => url.pathname === expectedDetailPath, { timeout: 3000 });
  } catch {
    assert.fail(`點擊列表最後一筆沒有進入明細頁 ${expectedDetailPath}`);
  }
  assert.equal(new URL(page.url()).pathname, expectedDetailPath, "列表最後一筆沒有導向正確的明細頁");
});

// T325 `底部導覽與列表操作按鈕的點擊範圍都至少 44 × 44`
// 逐一檢查導覽格與目前列表提供的操作按鈕實際可點擊盒尺寸。
Then("底部導覽與列表操作按鈕的點擊範圍都至少 44 × 44", async ({ world }: { world: FrontendWorld }) => {
  const page = world.page;
  const layout = new NarrowLayoutPage(page);
  const navigation = layout.mainNavigation;
  const navigationCells = navigation.locator("a, button");
  assert.ok((await navigationCells.count()) > 0, "找不到底部導覽格子");

  const assertMinimumHitArea = async (elements: typeof navigationCells, description: string) => {
    const count = await elements.count();
    for (let index = 0; index < count; index += 1) {
      const element = elements.nth(index);
      const label = (await element.getAttribute("aria-label")) ?? (await element.innerText()).trim();
      const box = await element.boundingBox();
      assert.ok(box, `${description}「${label}」沒有可見的點擊範圍`);
      assert.ok(
        box.width >= 44 && box.height >= 44,
        `${description}「${label}」點擊範圍為 ${box.width.toFixed(1)} × ${box.height.toFixed(1)}，小於 44 × 44 CSS px`,
      );
    }
  };

  await assertMinimumHitArea(navigationCells, "底部導覽格子");

  const path = new URL(page.url()).pathname;
  assert.ok([PAGE_PATHS["所有紀錄"], PAGE_PATHS["往來款"]].includes(path), `目前頁面「${path}」不是所有紀錄或往來款`);
  const operationButtons = layout.operationButtonsFor(path);

  assert.ok((await operationButtons.count()) > 0, "列表中沒有可驗證的操作按鈕");
  await assertMinimumHitArea(operationButtons, "列表操作按鈕");
});

Given('{string} 正在總覽的全域記帳表單', async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  await page.goto("/overview");
  await page.getByRole("button", { name: "＋記帳", exact: true }).click();
  await page.locator('[aria-label="記一筆"]').waitFor({ state: "visible" });
});

Then('桌面主要導覽列出 {string}', async ({ world }: { world: FrontendWorld }, itemList: string) => {
  const page = world.page;
  const expected = itemList.split("、").map((item) => item.trim());
  const navigation = page.getByRole("navigation", { name: "主要導覽" });
  await navigation.waitFor({ state: "visible" });
  assert.deepEqual((await navigation.getByRole("link").allTextContents()).map((item) => item.trim()), expected, "桌面主要導覽頁面或順序不符");
  await page.locator(".desktop-sidebar").getByRole("link", { name: "設定", exact: true }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "＋ 記一筆", exact: true }).click();
  await page.getByRole("dialog", { name: "記一筆" }).waitFor({ state: "visible" });
});

When('{string} 在全域表單輸入支出 {string} 金額 {int} 並儲存', async ({ world }: { world: FrontendWorld }, _userName: string, title: string, amount: number) => {
  const page = world.page;
  const sheet = page.locator('[aria-label="記一筆"]');
  await sheet.getByRole("textbox", { name: "項目" }).fill(title);
  await sheet.getByLabel("金額（元）", { exact: true }).fill(String(amount));
  const responsePromise = page.waitForResponse((response) => response.url().includes("/api/v1/transactions") && response.request().method() === "POST");
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  world.memo.globalEntryResponse = await responsePromise;
  world.memo.globalEntryTitle = title;
});

Then('全域記帳表單已成功新增 {string} 金額 {int}', async ({ world }: { world: FrontendWorld }, title: string, amount: number) => {
  const page = world.page;
  const response = world.memo.globalEntryResponse as import("@playwright/test").Response | undefined;
  assert.ok(response, "全域表單沒有送出新增交易 API");
  assert.equal(response.status(), 201, "全域表單新增交易未回傳 201");
  const transaction = await response.json();
  assert.equal(transaction.title, title);
  assert.equal(transaction.amount, amount);
  await page.locator('[aria-label="記一筆"]').waitFor({ state: "hidden" });
  const records = await world.api<{ items: Array<{ transaction?: { title: string; amount: number } }> }>("GET", "/records");
  assert.equal(records.status, 200);
  assert.ok(records.body.items.some((item) => item.transaction?.title === title && item.transaction.amount === amount), "成功交易沒有出現在權威紀錄查詢");
});

Then('全域記帳表單保留 {string} 並顯示儲存錯誤', async ({ world }: { world: FrontendWorld }, title: string) => {
  const page = world.page;
  const response = world.memo.globalEntryResponse as import("@playwright/test").Response | undefined;
  assert.ok(response, "全域表單沒有送出失敗請求");
  assert.equal(response.status(), 503, "故障注入應回傳暫時性 503");
  const sheet = page.locator('[aria-label="記一筆"]');
  await sheet.waitFor({ state: "visible" });
  assert.equal(await sheet.getByRole("textbox", { name: "項目" }).inputValue(), title, "失敗後項目輸入不可清空");
  assert.ok(await sheet.getByRole("alert").isVisible(), "失敗後應顯示錯誤訊息");
  assert.equal(await page.getByText("已儲存", { exact: true }).count(), 0, "失敗時不可顯示成功提示");
});

Then("底部導覽每格文字完整顯示", async ({ world }: { world: FrontendWorld }) => {
  const clipped = await world.page.locator(".mobile-navigation").evaluate((nav) =>
    [...nav.children].filter((item) => item.scrollWidth > item.clientWidth || item.scrollHeight > item.clientHeight).map((item) => item.getAttribute("aria-label")));
  assert.deepEqual(clipped, [], `底部導覽有文字被截斷：${clipped.join("、")}`);
});

Then("更多選單的 {string} 完整可見且可點選", async ({ world }: { world: FrontendWorld }, label: string) => {
  const button = world.page.getByRole("dialog", { name: "更多" }).getByRole("button", { name: label, exact: true });
  await button.click({ trial: true });
  const covered = await button.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return !element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  });
  assert.equal(covered, false, `「${label}」被其他元素蓋住`);
});

Then("記帳表單的焦點在 {string}", async ({ world }: { world: FrontendWorld }, label: string) => {
  const form = world.page.locator('[aria-label="記一筆"]');
  await form.getByLabel(label, { exact: true }).waitFor({ state: "visible" });
  assert.equal(await form.getByLabel(label, { exact: true }).evaluate((element) => element === document.activeElement), true, `焦點應在「${label}」`);
});

Then("記帳表單摘要顯示 {string}", async ({ world }: { world: FrontendWorld }, summary: string) => {
  const defaults = world.page.locator('[aria-label="記一筆"] .entry-defaults');
  await defaults.getByText(summary, { exact: true }).waitFor({ state: "visible" });
});

Given("{string} 在記帳表單輸入項目 {string}", async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
  const page = await world.pageFor(userName);
  await page.locator('[aria-label="記一筆"]').getByLabel("項目", { exact: true }).fill(title);
});

When("{string} 展開付款來源選單後按 Esc", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  const form = page.locator('[aria-label="記一筆"]');
  await form.locator(".entry-defaults").click();
  await form.getByRole("combobox", { name: "付款來源", exact: true }).click();
  await page.getByRole("option").first().waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
});

Then("付款來源選單已關閉，記帳表單仍保留 {string}", async ({ world }: { world: FrontendWorld }, title: string) => {
  const form = world.page.locator('[aria-label="記一筆"]');
  await world.page.getByRole("option").first().waitFor({ state: "hidden" });
  await form.getByLabel("項目", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await form.getByLabel("項目", { exact: true }).inputValue(), title);
});

When("{string} 按 Esc 關閉記帳表單後重新開啟", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  const form = page.locator('[aria-label="記一筆"]');
  await form.getByLabel("項目", { exact: true }).click();
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "＋記帳", exact: true }).click();
  await form.waitFor({ state: "visible" });
});

When("{string} 按取消後重新開啟記帳表單", async ({ world }: { world: FrontendWorld }, userName: string) => {
  const page = await world.pageFor(userName);
  const form = page.locator('[aria-label="記一筆"]');
  await form.getByRole("button", { name: "取消", exact: true }).click();
  await form.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "＋記帳", exact: true }).click();
  await form.waitFor({ state: "visible" });
});

Then("記帳表單的項目為 {string}", async ({ world }: { world: FrontendWorld }, title: string) => {
  const value = await world.page.locator('[aria-label="記一筆"]').getByLabel("項目", { exact: true }).inputValue();
  assert.equal(value, title);
});

Then("記帳表單的項目是空的", async ({ world }: { world: FrontendWorld }) => {
  const value = await world.page.locator('[aria-label="記一筆"]').getByLabel("項目", { exact: true }).inputValue();
  assert.equal(value, "");
});

Then("畫面提示 {string} 並提供 {string}", async ({ world }: { world: FrontendWorld }, message: string, action: string) => {
  const toast = world.page.locator(".save-toast");
  await toast.getByText(message, { exact: true }).waitFor({ state: "visible" });
  await toast.getByRole("button", { name: action, exact: true }).waitFor({ state: "visible" });
});

Given("下一次儲存的回應會遺失", async ({ world }: { world: FrontendWorld }) => {
  let lost = false;
  const creating = /\/api\/v1\/(transactions|debts|split-payments|paid-by-other|debts\/[^/]+\/settlements|transactions\/[^/]+\/refunds|plans\/fixed|plans\/installments)$/;
  await world.page.route(creating, async (route) => {
    if (lost || route.request().method() !== "POST") { await route.fallback(); return; }
    lost = true;
    await route.fetch();
    await route.abort("connectionfailed");
  });
});

When("{string} 輸入支出 {string} 金額 {int}，遇到連線失敗後再按一次儲存", async ({ world }: { world: FrontendWorld }, userName: string, title: string, amount: number) => {
  world.currentUserName = userName;
  const page = world.page;
  const sheet = page.locator('[aria-label="記一筆"]');
  await sheet.getByRole("textbox", { name: "項目" }).fill(title);
  await sheet.getByLabel("金額（元）", { exact: true }).fill(String(amount));
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  await sheet.getByRole("alert").waitFor({ state: "visible" });
  lostResponseMessages.set(world, (await sheet.getByRole("alert").textContent()) ?? "");
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  await page.locator(".save-toast").waitFor({ state: "visible" });
});

Then("記帳表單曾提示 {string}", async ({ world }: { world: FrontendWorld }, message: string) => {
  assert.equal(lostResponseMessages.get(world), message);
});

Then("帳上只有一筆 {string}", async ({ world }: { world: FrontendWorld }, title: string) => {
  // 「本月」以瀏覽器的時間為準：測試把瀏覽器時鐘固定在伺服器的測試日期。
  const month = await world.page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date()).slice(0, 7));
  const records = await world.api<{ items?: Array<{ transaction?: { title?: string } }> }>("GET", "/records", { query: { month } }, world.currentUserName!);
  assert.equal(records.status, 200, "讀取紀錄失敗");
  assert.equal((records.body.items ?? []).filter((item) => item.transaction?.title === title).length, 1, `「${title}」應恰有一筆`);
});

When("{string} 輸入借給 {string} 金額 {int}，遇到連線失敗後再按一次儲存", async ({ world }: { world: FrontendWorld }, userName: string, name: string, amount: number) => {
  world.currentUserName = userName;
  const page = world.page;
  const sheet = page.locator('[aria-label="記一筆"]');
  await sheet.getByRole("tab", { name: "借款", exact: true }).click();
  await sheet.getByRole("textbox", { name: "備註" }).fill("借款");
  await sheet.getByLabel("金額（元）", { exact: true }).fill(String(amount));
  await sheet.locator('input[name="counterparty"]').fill(name);
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  await sheet.getByRole("alert").waitFor({ state: "visible" });
  lostResponseMessages.set(world, (await sheet.getByRole("alert").textContent()) ?? "");
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  await page.locator(".save-toast").waitFor({ state: "visible" });
});

When("{string} 輸入借給 {string} 金額 {int}，連線失敗後關掉表單再打開並按儲存", async ({ world }: { world: FrontendWorld }, userName: string, name: string, amount: number) => {
  world.currentUserName = userName;
  const page = world.page;
  const sheet = page.locator('[aria-label="記一筆"]');
  await sheet.getByRole("tab", { name: "借款", exact: true }).click();
  await sheet.getByLabel("金額（元）", { exact: true }).fill(String(amount));
  await sheet.locator('input[name="counterparty"]').fill(name);
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  await sheet.getByRole("alert").waitFor({ state: "visible" });
  lostResponseMessages.set(world, (await sheet.getByRole("alert").textContent()) ?? "");
  // 點對象以外的地方收起建議清單，Esc 才會關閉表單。
  await sheet.getByRole("heading", { name: "記一筆" }).click();
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "＋記帳", exact: true }).click();
  await sheet.waitFor({ state: "visible" });
  await sheet.getByRole("button", { name: "儲存", exact: true }).click();
  await page.locator(".save-toast").waitFor({ state: "visible" });
});

Then("帳上只有一筆借給 {string} 的往來", async ({ world }: { world: FrontendWorld }, name: string) => {
  const board = await world.api<{ receivable?: { items?: Array<{ counterparty?: { name?: string } }> } }>("GET", "/debts", {}, world.currentUserName!);
  assert.equal(board.status, 200, "讀取往來失敗");
  assert.equal((board.body.receivable?.items ?? []).filter((item) => item.counterparty?.name === name).length, 1, `借給「${name}」應恰有一筆`);
});
