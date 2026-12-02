// 解析根目錄的 CHANGELOG.md，供設定頁顯示版本與「更新內容」。

export type ChangelogSection = { title: string; items: string[] };
export type ChangelogRelease = { version: string; date: string; sections: ChangelogSection[] };

const releaseHeading = /^## (\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2})\s*$/;

export function parseChangelog(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  const text = markdown.replace(/<!--[\s\S]*?-->/g, "");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const heading = releaseHeading.exec(line);
    if (heading) {
      releases.push({ version: heading[1], date: heading[2], sections: [] });
      continue;
    }
    const release = releases.at(-1);
    if (!release) continue;
    if (line.startsWith("### ")) {
      release.sections.push({ title: line.slice(4).trim(), items: [] });
    } else if (line.startsWith("- ")) {
      release.sections.at(-1)?.items.push(line.slice(2).trim());
    }
  }
  return releases;
}
