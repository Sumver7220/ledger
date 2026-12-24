import { describe, expect, it } from "vitest";
import { isTestMode, resolveDatabaseUrl } from "../../src/shared/server/db/database-url";

const dev = "postgresql://postgres:secret@localhost:5432/ledger_dev";
const test = "postgresql://postgres:secret@localhost:5432/ledger_test";

describe("isTestMode", () => {
  it("正式環境帶 LEDGER_TEST=1 直接拒絕", () => {
    expect(() => isTestMode({ NODE_ENV: "production", LEDGER_TEST: "1" })).toThrow(/正式環境不可開啟測試模式/);
  });

  it("正式環境沒帶 LEDGER_TEST 照常是正式模式", () => {
    expect(isTestMode({ NODE_ENV: "production" })).toBe(false);
  });

  it("開發與測試執行環境照常進入測試模式", () => {
    expect(isTestMode({ NODE_ENV: "development", LEDGER_TEST: "1" })).toBe(true);
    expect(isTestMode({ NODE_ENV: "test", LEDGER_TEST: "1" })).toBe(true);
    expect(isTestMode({ LEDGER_TEST: "1" })).toBe(true);
  });
});

describe("resolveDatabaseUrl", () => {
  it("測試模式連到不同的測試資料庫", () => {
    expect(resolveDatabaseUrl({ LEDGER_TEST: "1", DATABASE_URL: dev, TEST_DATABASE_URL: test })).toBe(test);
  });

  it("測試資料庫和日常資料庫相同時拒絕連線", () => {
    expect(() => resolveDatabaseUrl({ LEDGER_TEST: "1", DATABASE_URL: dev, TEST_DATABASE_URL: dev })).toThrow(/同一個資料庫/);
  });

  it("只有帳號密碼或查詢參數不同，仍視為同一個資料庫", () => {
    const sameDb = "postgresql://tester:other@LOCALHOST/ledger_dev?schema=public";
    expect(() => resolveDatabaseUrl({ LEDGER_TEST: "1", DATABASE_URL: dev, TEST_DATABASE_URL: sameDb })).toThrow(/同一個資料庫/);
  });

  it("localhost 與 127.0.0.1 視為同一主機", () => {
    const loopback = "postgresql://postgres:secret@127.0.0.1:5432/ledger_dev";
    expect(() => resolveDatabaseUrl({ LEDGER_TEST: "1", DATABASE_URL: dev, TEST_DATABASE_URL: loopback })).toThrow(/同一個資料庫/);
  });

  it("不同 port 是不同的資料庫", () => {
    const otherPort = "postgresql://postgres:secret@localhost:5433/ledger_dev";
    expect(resolveDatabaseUrl({ LEDGER_TEST: "1", DATABASE_URL: dev, TEST_DATABASE_URL: otherPort })).toBe(otherPort);
  });

  it("沒有設定日常資料庫時只檢查測試資料庫存在", () => {
    expect(resolveDatabaseUrl({ LEDGER_TEST: "1", TEST_DATABASE_URL: test })).toBe(test);
    expect(() => resolveDatabaseUrl({ LEDGER_TEST: "1", DATABASE_URL: dev })).toThrow(/TEST_DATABASE_URL/);
  });

  it("正式模式連到日常資料庫", () => {
    expect(resolveDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: dev, TEST_DATABASE_URL: dev })).toBe(dev);
  });
});
