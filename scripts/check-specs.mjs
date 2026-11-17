import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);
for (const side of ["backend", "frontend"]) {
  const root = `specs/truth/features/${side}`;
  const features = existsSync(root) ? files(root).filter((file) => file.endsWith(".feature")) : [];
  const scenarios = features.reduce((total, file) => total + (readFileSync(file, "utf8").match(/^\s*(?:Example|Scenario(?: Outline)?|場景(?:大綱)?|情境(?:大綱)?)[:：]/gm)?.length ?? 0), 0);
  if (!features.length || !scenarios) throw new Error(`${side}: missing feature scenarios; refuse an empty test run`);
  console.log(`${side}: ${features.length} feature files, ${scenarios} scenarios/outlines`);
}
if (!existsSync("specs/truth/contracts/openapi.yaml")) throw new Error("Missing portable OpenAPI source");
