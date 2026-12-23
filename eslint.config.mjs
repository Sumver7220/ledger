import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 畫面一律用 src/shared/ui/api.ts 跟伺服器要資料：查看對方帳本、登入過期與斷線都在那裡處理，直接 fetch 會漏掉。
    files: ["src/features/*/ui/**/*.{ts,tsx}", "src/shared/ui/**/*.{ts,tsx}", "src/app/(ledger)/**/*.{ts,tsx}"],
    ignores: ["src/shared/ui/api.ts"],
    rules: {
      "no-restricted-globals": ["error", { name: "fetch", message: "請改用 @/shared/ui/api 的 api()。" }],
      "no-restricted-properties": ["error", { object: "window", property: "fetch", message: "請改用 @/shared/ui/api 的 api()。" }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".agents/skills/**",
    ".next-*/**",
    ".features-gen*/**",
    ".cucumber-t*.mjs",
    "test-results/**",
    "playwright-report/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
