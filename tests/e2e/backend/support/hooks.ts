import { After, AfterAll, Before, BeforeAll, setDefaultTimeout } from "@cucumber/cucumber";
import { testEndpoint } from "./api-client";
import { prisma } from "../../../../src/server/db/prisma";
import { db, truncateAll } from "../../shared/db";
import { cleanupTempFiles } from "../../shared/files/temp";
import { startServer, stopServer } from "./server";

// 第一次打到各 route 時 next dev 需要編譯，單步預留較長時間。
setDefaultTimeout(60_000);
let executedScenarios = 0;

BeforeAll({ timeout: 240_000 }, async () => {
  await startServer();
});

// 每個 scenario 從空的測試資料庫、預設時鐘（Asia/Taipei 2026-11-25 10:00）與關閉的故障注入開始。
Before(async () => {
  executedScenarios++;
  await truncateAll();
  await testEndpoint("DELETE", "clock");
  await testEndpoint("DELETE", "fault");
});

After(() => {
  cleanupTempFiles();
});

AfterAll(async () => {
  await db.end();
  await prisma.$disconnect();
  await stopServer();
  if (executedScenarios === 0) throw new Error("No backend BDD scenarios executed; refusing an empty successful run.");
});
