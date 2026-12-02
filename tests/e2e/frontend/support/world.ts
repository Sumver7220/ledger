import type { Browser, BrowserContext, Download, Page } from "@playwright/test";
import { apiRequestAt, testEndpointAt, type ApiPayload, type ApiResponse, type RequestOptions } from "../../shared/http";
import { createTestUser, type TestUser } from "../../shared/users";
import { lastApiResponse, trackApi, type ObservedApiResponse } from "./wait";

export interface Ref {
  id: string;
  version?: number;
  [extra: string]: unknown;
}

export interface Viewport {
  width: number;
  height: number;
}

export const DEFAULT_USER = "小安";
export const DESKTOP: Viewport = { width: 1440, height: 1000 };

/** /api/test/snapshot 的回應：帳務表名 → 該帳本的列。 */
export type UiSnapshot = Record<string, unknown[]>;

// 前端 BDD 的 world：每位使用者一個隔離的 browser context；各句 stepdef 依 dsl.md「回寫」欄寫入對應欄位。
export class FrontendWorld {
  users: Record<string, TestUser> = {};
  contexts: Record<string, BrowserContext> = {};
  pages: Record<string, Page> = {};
  currentUserName?: string;
  viewport?: Viewport;
  longName?: string;
  csvFile?: string;
  backupFile?: string;
  prototypeStorageHash?: string;

  transactions: Record<string, Ref> = {};
  debts: Record<string, Record<string, Ref>> = {};
  budgets: Record<string, Ref> = {};
  plans: Record<string, Ref> = {};
  imports: Record<string, Ref> = {};
  memo: Record<string, unknown> = {};
  downloads: Download[] = [];
  postRequestCount = 0;
  postRequestStatuses: number[] = [];

  beforeSnapshot?: UiSnapshot;

  constructor(
    private readonly browser: Browser,
    readonly baseUrl: string,
  ) {}

  /** 取得（必要時建立）使用者；未指定名稱時用情境中的帳本擁有者，沒有任何使用者時為「小安」。 */
  async user(name?: string): Promise<TestUser> {
    const key = name ?? this.currentUserName ?? DEFAULT_USER;
    if (!this.users[key]) this.users[key] = await createTestUser(this.baseUrl, key);
    this.currentUserName ??= key;
    return this.users[key];
  }

  /** 該使用者已登入的 page；第一次呼叫時以指定視窗（預設桌機 1440 × 1000）建立隔離的 context。 */
  async pageFor(name?: string, viewport: Viewport = DESKTOP): Promise<Page> {
    const user = await this.user(name);
    return this.pages[user.name] ?? this.openContext(user.name, viewport);
  }

  /** 以指定視窗為該使用者開新的 browser context 並登入，取代他原本的 context。 */
  async openContext(name: string, viewport: Viewport = DESKTOP): Promise<Page> {
    const user = await this.user(name);
    await this.contexts[user.name]?.close();
    const isSmallScreen = viewport.width <= 920;
    const context = await this.browser.newContext({
      viewport,
      baseURL: this.baseUrl,
      isMobile: isSmallScreen,
      hasTouch: isSmallScreen,
    });
    const [cookieName, ...rest] = user.cookie.split("=");
    await context.addCookies([{ name: cookieName, value: rest.join("="), url: this.baseUrl }]);
    await this.syncBrowserClock(context);
    const page = await context.newPage();
    trackApi(page);
    page.on("download", (download) => this.downloads.push(download));
    this.contexts[user.name] = context;
    this.pages[user.name] = page;
    return page;
  }

  /** 以同一帳號 cookie 開啟第二個裝置 context，不影響主要 context。 */
  async openSecondContext(name: string, viewport: Viewport = DESKTOP): Promise<Page> {
    const user = await this.user(name);
    await this.contexts.second?.close();
    const isSmallScreen = viewport.width <= 920;
    const context = await this.browser.newContext({
      viewport,
      baseURL: this.baseUrl,
      isMobile: isSmallScreen,
      hasTouch: isSmallScreen,
    });
    const [cookieName, ...rest] = user.cookie.split("=");
    await context.addCookies([{ name: cookieName, value: rest.join("="), url: this.baseUrl }]);
    await this.syncBrowserClock(context);
    const page = await context.newPage();
    trackApi(page);
    page.on("download", (download) => this.downloads.push(download));
    this.contexts.second = context;
    this.pages.second = page;
    return page;
  }

  /** 瀏覽器的「今天」跟測試伺服器的時鐘對齊（預設 2026-11-25），月份與預設日期才不會隨真實日期漂移。
      只固定 Date，計時器照常跑。 */
  private async syncBrowserClock(context: BrowserContext): Promise<void> {
    const response = await testEndpointAt(this.baseUrl, "GET", "clock");
    if (!response.ok) throw new Error(`讀取測試時鐘失敗（${response.status}）`);
    const { now } = (await response.json()) as { now: string };
    await context.clock.setFixedTime(new Date(now));
  }

  /** 目前使用者的 page（必須已開啟）。 */
  get page(): Page {
    const page = this.currentUserName ? this.pages[this.currentUserName] : undefined;
    if (!page) throw new Error("尚未為目前使用者開啟頁面");
    return page;
  }

  get lastApiResponse(): ObservedApiResponse | undefined {
    return this.currentUserName && this.pages[this.currentUserName] ? lastApiResponse(this.page) : undefined;
  }

  /** API fixture：以該使用者 session 呼叫 /api/v1（Given 建態與權威狀態確認用）。 */
  async api<T = ApiPayload>(method: string, path: string, options: RequestOptions = {}, name?: string): Promise<ApiResponse<T>> {
    const user = await this.user(name);
    return apiRequestAt<T>(this.baseUrl, method, path, { cookie: user.cookie, ...options });
  }

  /** 經 /api/test/snapshot 取得該使用者帳本的帳務表快照。 */
  async snapshot(name?: string): Promise<UiSnapshot> {
    const user = await this.user(name);
    const response = await testEndpointAt(this.baseUrl, "GET", "snapshot", { query: { ledgerId: user.ledgerId } });
    if (!response.ok) throw new Error(`取得快照失敗（${response.status}）`);
    return ((await response.json()) as { tables: UiSnapshot }).tables;
  }

  async dispose(): Promise<void> {
    await Promise.all(Object.values(this.contexts).map((context) => context.close()));
  }
}


