import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// 單元測試涵蓋專案架構、domain 層純規則、伺服器設定防護與捷徑檔產生；E2E 由 cucumber 與 playwright-bdd 負責。
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/architecture/**/*.test.ts", "tests/domain/**/*.test.ts", "tests/server/**/*.test.ts", "tests/scripts/**/*.test.ts", "tests/styles/**/*.test.ts"],
  },
});
