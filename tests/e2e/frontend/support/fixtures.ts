import { createBdd, test as base } from "playwright-bdd";
import { cleanupTempFiles } from "../../shared/files/temp";
import { db, resetDatabase } from "../../shared/db";
import { testEndpointAt } from "../../shared/http";
import { FrontendWorld } from "./world";

type ScenarioFixtures = {
  world: FrontendWorld;
  /** 每個 scenario 從空的測試資料庫、預設時鐘與關閉的故障注入開始。 */
  cleanLedger: void;
};

type WorkerFixtures = {
  /** worker 結束時關閉測試資料庫連線。 */
  databasePool: void;
};

export const test = base.extend<ScenarioFixtures, WorkerFixtures>({
  databasePool: [
    async ({}, use) => {
      await use();
      await db.end();
    },
    { scope: "worker", auto: true },
  ],
  cleanLedger: [
    async ({ baseURL }, use) => {
      await resetDatabase();
      await testEndpointAt(baseURL!, "DELETE", "clock");
      await testEndpointAt(baseURL!, "DELETE", "fault");
      await use();
      cleanupTempFiles();
    },
    { auto: true },
  ],
  world: async ({ browser, baseURL }, use) => {
    const world = new FrontendWorld(browser, baseURL!);
    // Playwright fixture setup uses `use`; this is not a React hook call.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    await use(world);
    await world.dispose();
  },
});

export const { Given, When, Then, Before, After } = createBdd(test);
