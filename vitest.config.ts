import { defineConfig } from "vitest/config";

// 單元測試涵蓋 domain 層純規則、伺服器設定防護與捷徑檔產生；E2E 由 cucumber 與 playwright-bdd 負責。
export default defineConfig({
  test: {
    include: ["tests/domain/**/*.test.ts", "tests/server/**/*.test.ts", "tests/scripts/**/*.test.ts", "tests/styles/**/*.test.ts"],
  },
});
