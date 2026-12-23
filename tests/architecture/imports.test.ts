import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// ARCHITECTURE.md 的規範 1–5。新增例外之前，先看是不是檔案放錯位置。

/** 還沒搬到 features/ 或 shared/ 的舊資料夾；只能變少。 */
const LEGACY_FOLDERS = ["components", "domain", "lib", "server"];
/** 還直接操作資料庫的 API；只能變少。 */
const ROUTES_USING_DATABASE: string[] = [
  "src/app/api/v1/analysis/route.ts",
  "src/app/api/v1/backup/route.ts",
  "src/app/api/v1/categories/[categoryId]/archive/route.ts",
  "src/app/api/v1/categories/[categoryId]/restore/route.ts",
  "src/app/api/v1/categories/[categoryId]/route.ts",
  "src/app/api/v1/categories/route.ts",
  "src/app/api/v1/counterparties/route.ts",
  "src/app/api/v1/data-imports/[importId]/cancel/route.ts",
  "src/app/api/v1/data-imports/[importId]/choices/route.ts",
  "src/app/api/v1/data-imports/[importId]/route.ts",
  "src/app/api/v1/data-imports/route.ts",
  "src/app/api/v1/debts/[debtId]/settlements/[settlementId]/route.ts",
  "src/app/api/v1/payment-sources/[paymentSourceId]/route.ts",
  "src/app/api/v1/payment-sources/route.ts",
  "src/app/api/v1/plans/[planId]/amount/route.ts",
  "src/app/api/v1/plans/[planId]/dates/route.ts",
  "src/app/api/v1/plans/[planId]/periods/[sequence]/link/route.ts",
  "src/app/api/v1/plans/[planId]/periods/[sequence]/skip/route.ts",
  "src/app/api/v1/plans/[planId]/route.ts",
  "src/app/api/v1/plans/[planId]/status/route.ts",
  "src/app/api/v1/plans/fixed/route.ts",
  "src/app/api/v1/plans/installments/route.ts",
  "src/app/api/v1/plans/route.ts",
  "src/app/api/v1/split-payments/route.ts",
  "src/app/api/v1/statement-imports/[batchId]/column-mapping/route.ts",
  "src/app/api/v1/statement-imports/[batchId]/retry/route.ts",
  "src/app/api/v1/statement-imports/[batchId]/route.ts",
  "src/app/api/v1/statement-imports/[batchId]/rows/[rowId]/backfill/route.ts",
  "src/app/api/v1/statement-imports/[batchId]/rows/[rowId]/ignore/route.ts",
  "src/app/api/v1/statement-imports/[batchId]/rows/[rowId]/link/route.ts",
  "src/app/api/v1/statement-imports/[batchId]/rows/[rowId]/refund/route.ts",
  "src/app/api/v1/statement-imports/route.ts",
  "src/app/api/v1/transactions/[transactionId]/refunds/[refundId]/route.ts",
];

const FOLDERS = ["app", "contracts", "features", "generated", "shared", "styles"];
const LAYERS = ["domain", "server", "ui"];

function filesIn(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const file = path.posix.join(folder, name);
    return statSync(file).isDirectory() ? filesIn(file) : /\.tsx?$/.test(name) ? [file] : [];
  });
}

const files = readdirSync("src")
  .filter((name) => name !== "generated")
  .flatMap((name) => statSync(`src/${name}`).isDirectory() ? filesIn(`src/${name}`) : [`src/${name}`]);

function resolveImport(from: string, specifier: string) {
  const base = specifier.startsWith("@/") ? `src/${specifier.slice(2)}`
    : specifier.startsWith(".") ? path.posix.join(path.posix.dirname(from), specifier) : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((file) => /\.tsx?$/.test(file) && existsSync(file)) ?? null;
}

const IMPORT = /(?:\bfrom\s+|\bimport\s+|\bimport\(\s*)["']([^"']+)["']/g;
const importsOf = new Map(files.map((file) => [
  file,
  [...readFileSync(file, "utf8").matchAll(IMPORT)].map((match) => resolveImport(file, match[1])).filter((target) => target !== null),
]));
const imports = [...importsOf].flatMap(([from, targets]) => targets.map((to) => ({ from, to })));

/** 檔案屬於哪個功能（或 app、shared）與哪一層；舊資料夾與產生檔是 null。 */
function placeOf(file: string) {
  const [, area, second, third] = file.split("/");
  if (area === "app") return { owner: "app", layer: "app" };
  if (area === "shared") return { owner: "shared", layer: second };
  if (area === "features") return { owner: second, layer: third };
  return null;
}

/** 列出違反規則的引用；空陣列代表全部遵守。 */
function violations(broken: (from: NonNullable<ReturnType<typeof placeOf>>, to: NonNullable<ReturnType<typeof placeOf>>) => boolean) {
  return imports.filter(({ from, to }) => {
    const [a, b] = [placeOf(from), placeOf(to)];
    return a && b && broken(a, b);
  }).map(({ from, to }) => `${from} → ${to}`);
}

/** 找出繞圈的引用，例如 a → b → a。 */
function cycles(graph: Map<string, string[]>) {
  const found: string[] = [];
  const done = new Set<string>();
  const visit = (node: string, trail: string[]) => {
    const start = trail.indexOf(node);
    if (start >= 0) { found.push([...trail.slice(start), node].join(" → ")); return; }
    if (done.has(node)) return;
    for (const next of graph.get(node) ?? []) visit(next, [...trail, node]);
    done.add(node);
  };
  for (const node of graph.keys()) visit(node, []);
  return found;
}

describe("專案架構（ARCHITECTURE.md）", () => {
  it("檔案都放在規定的資料夾", () => {
    const folders = readdirSync("src").filter((name) => statSync(`src/${name}`).isDirectory());
    expect(folders.filter((name) => !FOLDERS.includes(name))).toEqual(LEGACY_FOLDERS);
    const misplaced = files.filter((file) => {
      const place = placeOf(file);
      return place && place.owner !== "app" && !LAYERS.includes(place.layer);
    });
    expect(misplaced).toEqual([]);
  });

  it("規範 1：API 檔案不直接操作資料庫", () => {
    const routes = imports
      .filter(({ from, to }) => from.startsWith("src/app/") && !from.startsWith("src/app/api/test/") && to.endsWith("/server/db/prisma.ts"))
      .map(({ from }) => from).sort();
    expect(routes).toEqual(ROUTES_USING_DATABASE);
  });

  it("規範 2：ui 和 server 互不引用", () => {
    expect(violations((from, to) => (from.layer === "ui" && to.layer === "server") || (from.layer === "server" && to.layer === "ui"))).toEqual([]);
  });

  it("規範 3：domain 只引用 domain", () => {
    expect(violations((from, to) => from.layer === "domain" && to.layer !== "domain")).toEqual([]);
  });

  it("規範 4：shared 不引用功能，功能與 shared 都不引用 app", () => {
    expect(violations((from, to) => (from.owner === "shared" && to.owner !== "shared") || (from.owner !== "app" && to.owner === "app"))).toEqual([]);
  });

  it("規範 5：功能之間、檔案之間都不繞圈引用", () => {
    const features = new Map<string, string[]>();
    for (const { from, to } of imports) {
      const [a, b] = [placeOf(from)?.owner, placeOf(to)?.owner];
      if (!a || !b || a === b || [a, b].some((owner) => owner === "app" || owner === "shared")) continue;
      features.set(a, [...(features.get(a) ?? []), b]);
    }
    expect(cycles(features)).toEqual([]);
    expect(cycles(importsOf)).toEqual([]);
  });
});
