import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { releases } from "@/server/changelog";

export default function Page() {
  return <main id="main-content" tabIndex={-1} className="page-wrap settings-page">
    <div className="page-heading"><div><Link className="debt-back-link" href="/settings"><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />設定</Link><h1>更新內容</h1></div></div>
    {releases.map((release, index) => <section key={release.version} className="panel settings-panel changelog-release" aria-label={`版本 ${release.version}`}>
      <div className="changelog-release-title">
        <h2>版本 {release.version}</h2>
        {index === 0 && <span className="settings-default">目前版本</span>}
        <time dateTime={release.date}>{release.date.replaceAll("-", "/")}</time>
      </div>
      {release.sections.map((section) => <div key={section.title} className="changelog-section">
        <h3>{section.title}</h3>
        <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>
      </div>)}
    </section>)}
  </main>;
}
