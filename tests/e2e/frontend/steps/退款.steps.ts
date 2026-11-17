// 權威 DSL：specs/truth/features/frontend/退款/dsl.md
// 本檔只承接該 dsl.md 的句型（tasks.md Phase 3）。
import assert from "node:assert/strict";
import { Given, Then, When } from "../support/fixtures";
import { selectMantineDate } from "../support/mantine-controls";
import { apiRequestCount } from "../support/wait";
import { settle } from "../support/wait";
import type { FrontendWorld } from "../support/world";

async function submitRefundAndWait(page: FrontendWorld["page"], buttonName: "儲存" | "記退款") {
  const refundResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === "POST"
      && url.pathname.startsWith("/api/v1/transactions/")
      && url.pathname.endsWith("/refunds");
  });
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  await refundResponse;
  await settle(page);
}

// T360：依代墊交易取得指定對象的往來，再以 API fixture 建立預設今天的結清。
Given(
  '{string} 已還 {string} 的代墊 {int}',
  async ({ world }: { world: FrontendWorld }, counterpartyName: string, title: string, amount: number) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的代墊交易，請先建立交易`);

    const detail = await world.api<{
      kind?: string;
      shares?: Array<{ debtId?: string; counterparty?: { name?: string } }>;
    }>("GET", `/transactions/${transaction.id}`);
    assert.equal(detail.status, 200, `讀取「${title}」代墊交易失敗（${detail.status}）`);
    assert.equal(detail.body.kind, "split_payment", `「${title}」不是代墊付款`);
    const share = detail.body.shares?.find((item) => item.counterparty?.name === counterpartyName);
    assert.ok(share?.debtId, `「${title}」沒有對象「${counterpartyName}」的代墊往來`);

    const settled = await world.api(
      "POST",
      `/debts/${share.debtId}/settlements`,
      { body: { amount, settledOn: "2026-11-25" } },
    );
    assert.equal(
      settled.status,
      201,
      `建立「${counterpartyName}」對「${title}」的代墊結清失敗（${settled.status}）：${JSON.stringify(settled.body)}`,
    );
  },
);

// T365：確認退款預告文字已依分配差額更新；T362 已確認填寫時不會送出請求。
Then(
  '記退款面板預告 {string}',
  async ({ world }: { world: FrontendWorld }, preview: string) => {
    const page = world.page;
    await page.getByText(preview, { exact: true }).waitFor({ state: "visible" });
  },
);

// T366：退款被 API 拒絕時，面板保留開啟並顯示原文錯誤。
Then(
  '記退款面板顯示錯誤 {string}',
  async ({ world }: { world: FrontendWorld }, errorMessage: string) => {
    const page = world.page;
    const panel = page.getByText("退款紀錄", { exact: true }).locator("..");

    await panel.waitFor({ state: "visible" });
    await panel.getByText(errorMessage, { exact: true }).waitFor({ state: "visible" });

    const response = world.lastApiResponse;
    assert.ok(response, "記退款失敗後應記錄 API 回應");
    assert.equal(response.method, "POST", "記退款失敗應來自 POST API 回應");
    assert.match(response.url, /\/api\/v1\/transactions\/[^/]+\/refunds$/);
    assert.ok(response.status >= 400, `退款 API 應回傳錯誤狀態（實際為 ${response.status}）`);
    assert.equal(response.body?.error?.message, errorMessage, "面板錯誤應與 API 權威錯誤訊息一致");
  },
);

// T362：填入退款與分配後等待預告更新，並確認尚未送出退款請求。
When(
  '{string} 在記退款面板填入退款 {int}，分配自己 {int}、{string} {int}，尚未儲存',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    refundAmount: number,
    selfAmount: number,
    counterpartyName: string,
    counterpartyAmount: number,
  ) => {
    const page = await world.pageFor(userName);
    const requestCount = apiRequestCount(page);
    world.currentUserName = userName;

    await page.getByLabel("退款金額", { exact: true }).fill(String(refundAmount));
    await page.getByLabel("自己分得", { exact: true }).fill(String(selfAmount));
    await page.getByLabel(`${counterpartyName} 分得`, { exact: true }).fill(String(counterpartyAmount));
    await page.getByText(/將新增退款應退還/, { exact: false }).waitFor({ state: "visible" });

    assert.equal(apiRequestCount(page), requestCount, "尚未儲存退款時不應送出 API 請求");
  },
);

// T363：填入退款金額與分配後儲存，等待退款 API 回應完成。
When(
  '{string} 在記退款面板填入退款 {int}，分配自己 {int}、{string} {int} 並儲存',
  async (
    { world }: { world: FrontendWorld },
    userName: string,
    refundAmount: number,
    selfAmount: number,
    counterpartyName: string,
    counterpartyAmount: number,
  ) => {
    const page = await world.pageFor(userName);
    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);

    await page.getByLabel("退款金額", { exact: true }).fill(String(refundAmount));
    await page.getByLabel("自己分得", { exact: true }).fill(String(selfAmount));
    await page.getByLabel(`${counterpartyName} 分得`, { exact: true }).fill(String(counterpartyAmount));

    await submitRefundAndWait(page, "儲存");
    assert.equal(world.lastApiResponse?.method, "POST", "儲存退款後應記錄 API 回應");
    assert.match(world.lastApiResponse?.url ?? "", /\/api\/v1\/transactions\/[^/]+\/refunds$/);
  },
);

// T364：填入退款日期與金額後儲存，等待退款 API 回應完成。
When(
  '{string} 在記退款面板填入退款日期 {date}、退款 {amount} 並儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, refundDate: string, refundAmount: number) => {
    const page = await world.pageFor(userName);
    world.currentUserName = userName;
    world.beforeSnapshot = await world.snapshot(userName);

    await selectMantineDate(page, page, "退款日期", refundDate);
    await page.getByLabel("退款金額", { exact: true }).fill(String(refundAmount));

    await submitRefundAndWait(page, "記退款");
    assert.equal(world.lastApiResponse?.method, "POST", "儲存退款後應記錄 API 回應");
    assert.match(world.lastApiResponse?.url ?? "", /\/api\/v1\/transactions\/[^/]+\/refunds$/);
  },
);

// T361：開啟指定交易的明細頁，再由畫面操作開啟記退款面板。
Given(
  '{string} 正在 {string} 的記退款面板',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);

    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    const transactionLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return response.request().method() === "GET"
        && url.pathname === `/api/v1/transactions/${transaction.id}`
        && response.status() === 200;
    });
    await page.goto(`/records/${transaction.id}`);
    await transactionLoaded;
    await settle(page);

    await page.getByRole("button", { name: `退款${title}`, exact: true }).click();
    await page.getByText("退款紀錄", { exact: true }).waitFor({ state: "visible" });
  },
);

// T367：核對退款後明細頁的原交易金額與累計退款，並以交易 API 作權威確認。
Then(
  '{string} 的明細頁顯示金額 {amount}、累計已退款 {amount}',
  async ({ world }: { world: FrontendWorld }, title: string, amount: number, refundedTotal: number) => {
    const transaction = world.transactions[title];
    assert.ok(transaction?.id, `找不到「${title}」的交易`);
    assert.ok(world.currentUserName, "目前沒有已載入交易明細頁的使用者");

    const page = world.page;
    assert.equal(new URL(page.url()).pathname, `/records/${transaction.id}`, `「${title}」明細頁尚未載入`);
    await page.getByText(title, { exact: true }).waitFor({ state: "visible" });
    await page.getByText(`−NT$ ${amount.toLocaleString("en-US")}`, { exact: true }).waitFor({ state: "visible" });
    await page.getByText(new RegExp(`已退款 NT\\$ ${refundedTotal.toLocaleString("en-US")}・可退 NT\\$ \\d[\\d,]*`), { exact: true }).waitFor({ state: "visible" });

    const authoritative = await world.api<{ title?: string; amount?: number; refundedTotal?: number }>(
      "GET",
      `/transactions/${transaction.id}`,
      {},
      world.currentUserName,
    );
    assert.equal(authoritative.status, 200, `讀取「${title}」交易權威明細失敗（${authoritative.status}）`);
    assert.equal(authoritative.body.title, title, "交易 API 項目與預期不一致");
    assert.equal(authoritative.body.amount, amount, "交易 API 原金額與預期不一致");
    assert.equal(authoritative.body.refundedTotal, refundedTotal, "交易 API 累計已退款與預期不一致");
  },
);

When(
  '{string} 在記退款面板填入退款 {amount}，遇到連線失敗後再按一次儲存',
  async ({ world }: { world: FrontendWorld }, userName: string, amount: number) => {
    world.currentUserName = userName;
    const page = await world.pageFor(userName);
    await page.getByLabel("退款金額", { exact: true }).fill(String(amount));
    await page.getByRole("button", { name: "記退款", exact: true }).click();
    await page.getByText("連線失敗，這筆可能還沒存。內容都還在，再按一次儲存不會重複記帳。", { exact: true }).waitFor({ state: "visible" });
    await submitRefundAndWait(page, "記退款");
  },
);

Then(
  '這筆交易只有一筆退款 {amount}',
  async ({ world }: { world: FrontendWorld }, amount: number) => {
    const page = await world.pageFor(world.currentUserName!);
    const transactionId = new URL(page.url()).pathname.split("/").at(-1);
    const detail = await world.api<{ refunds?: Array<{ amount?: number }> }>("GET", `/transactions/${transactionId}`, {}, world.currentUserName!);
    assert.equal(detail.status, 200, "讀取交易明細失敗");
    assert.deepEqual((detail.body.refunds ?? []).map((refund) => refund.amount), [amount], "退款筆數或金額不符");
  },
);

// 2026-11-06 全站 audit：退款的修改與刪除搬到明細頁。
async function openTransactionDetail(world: FrontendWorld, userName: string, title: string) {
  const transaction = world.transactions[title];
  assert.ok(transaction?.id, `找不到「${title}」的交易，請先建立交易`);
  world.currentUserName = userName;
  const page = await world.pageFor(userName);
  const loaded = page.waitForResponse((response) => response.request().method() === "GET"
    && new URL(response.url()).pathname === `/api/v1/transactions/${transaction.id}` && response.status() === 200);
  await page.goto(`/records/${transaction.id}`);
  await loaded;
  await settle(page);
  return { page, transactionId: transaction.id };
}

// 畫面日期是「11 月 5 日」，不在今年時前面多年份。
const refundButton = (page: FrontendWorld["page"], action: "修改" | "刪除", refundDate: string) =>
  page.getByRole("button", { name: new RegExp(`^${action} (\\d{4} 年 )?${Number(refundDate.slice(5, 7))} 月 ${Number(refundDate.slice(8, 10))} 日 的退款$`) });

const refundWrite = (page: FrontendWorld["page"], method: "PATCH" | "DELETE", transactionId: string) => page.waitForResponse((response) =>
  response.request().method() === method && new URL(response.url()).pathname.startsWith(`/api/v1/transactions/${transactionId}/refunds/`));

When(
  '{string} 在 {string} 的明細頁把 {date} 的退款改成 {amount}',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, refundDate: string, amount: number) => {
    const { page, transactionId } = await openTransactionDetail(world, userName, title);
    await refundButton(page, "修改", refundDate).click();
    const form = page.getByRole("form", { name: "修改退款" });
    await form.getByLabel("退款金額", { exact: true }).fill(String(amount));
    const saved = refundWrite(page, "PATCH", transactionId);
    await form.getByRole("button", { name: "儲存修改", exact: true }).click();
    assert.equal((await saved).status(), 200, "修改退款應成功");
    await page.getByText("退款已更新", { exact: true }).waitFor({ state: "visible" });
  },
);

When(
  '{string} 在 {string} 的明細頁點選刪除 {date} 的退款',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, refundDate: string) => {
    const { page } = await openTransactionDetail(world, userName, title);
    const requestCount = apiRequestCount(page);
    await refundButton(page, "刪除", refundDate).click();
    await page.getByRole("group", { name: "確認刪除退款" }).waitFor({ state: "visible" });
    assert.equal(apiRequestCount(page), requestCount, "還沒確認時不應送出請求");
  },
);

When(
  '{string} 在 {string} 的明細頁刪除 {date} 的退款並確認',
  async ({ world }: { world: FrontendWorld }, userName: string, title: string, refundDate: string) => {
    const { page, transactionId } = await openTransactionDetail(world, userName, title);
    await refundButton(page, "刪除", refundDate).click();
    const deleted = refundWrite(page, "DELETE", transactionId);
    await page.getByRole("group", { name: "確認刪除退款" }).getByRole("button", { name: "確認刪除", exact: true }).click();
    assert.equal((await deleted).status(), 200, "刪除退款應成功");
    await page.getByText("退款已刪除", { exact: true }).waitFor({ state: "visible" });
  },
);

Then(
  '明細頁說明 {string}，退款還沒刪除',
  async ({ world }: { world: FrontendWorld }, message: string) => {
    const page = world.page;
    const confirm = page.getByRole("group", { name: "確認刪除退款" });
    await confirm.getByText(message, { exact: true }).waitFor({ state: "visible" });
    await confirm.getByRole("button", { name: "確認刪除", exact: true }).waitFor({ state: "visible" });
    const transactionId = new URL(page.url()).pathname.split("/").at(-1);
    const detail = await world.api<{ refunds?: unknown[] }>("GET", `/transactions/${transactionId}`, {}, world.currentUserName!);
    assert.equal(detail.status, 200, "讀取交易明細失敗");
    assert.equal(detail.body.refunds?.length, 1, "還沒確認，退款不應被刪除");
  },
);
