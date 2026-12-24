import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseChangelog } from "../../src/features/settings/domain/changelog";

const changelog = readFileSync("CHANGELOG.md", "utf8");
const packageVersion = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;

describe("parseChangelog", () => {
  it("reads releases, sections and items, skipping comments", () => {
    const releases = parseChangelog([
      "# 更新內容", "", "<!--", "## 9.9.9 — 2000-01-01", "-->",
      "## 1.1.0 — 2026-12-02", "### 新功能", "- 甲", "- 乙", "### 修正", "- 丙",
      "## 1.0.0 — 2026-11-23", "### 改善", "- 丁",
    ].join("\n"));
    expect(releases).toEqual([
      { version: "1.1.0", date: "2026-12-02", sections: [{ title: "新功能", items: ["甲", "乙"] }, { title: "修正", items: ["丙"] }] },
      { version: "1.0.0", date: "2026-11-23", sections: [{ title: "改善", items: ["丁"] }] },
    ]);
  });
});

describe("CHANGELOG.md", () => {
  const releases = parseChangelog(changelog);

  it("has package.json at the newest release", () => {
    expect(releases[0]?.version).toBe(packageVersion);
  });

  it("lists releases newest first with unique versions", () => {
    const keys = releases.map((r) => r.version.split(".").map(Number));
    for (let i = 1; i < keys.length; i += 1) {
      const [a, b] = [keys[i - 1], keys[i]];
      const newer = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
      expect(newer, `${releases[i - 1].version} should be newer than ${releases[i].version}`).toBeGreaterThan(0);
    }
  });

  it("only uses the three section names and never leaves one empty", () => {
    for (const release of releases) {
      expect(release.sections.length, release.version).toBeGreaterThan(0);
      for (const section of release.sections) {
        expect(["新功能", "改善", "修正"]).toContain(section.title);
        expect(section.items.length, `${release.version} ${section.title}`).toBeGreaterThan(0);
      }
    }
  });
});
