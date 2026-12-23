import { After, AfterAll, Before, BeforeAll, setDefaultTimeout } from "@cucumber/cucumber";
import { testEndpoint } from "./api-client";
import { prisma } from "../../../../src/shared/server/db/prisma";
import { db, resetDatabase } from "../../shared/db";
import { cleanupTempFiles } from "../../shared/files/temp";
import { setTransport } from "../../shared/transport";
import { callApp } from "./app";
import { startServer, stopServer, usesHttpServer } from "./server";

// 走 HTTP 時第一次打到各 route，next dev 需要編譯，單步預留較長時間。
setDefaultTimeout(60_000);

BeforeAll({ timeout: 240_000 }, async () => {
  if (usesHttpServer) await startServer();
  else setTransport(callApp);
});

// 每個 scenario 從空的測試資料庫、預設時鐘（Asia/Taipei 2026-11-25 10:00）與關閉的故障注入開始。
Before(async () => {
  await resetDatabase();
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
});
