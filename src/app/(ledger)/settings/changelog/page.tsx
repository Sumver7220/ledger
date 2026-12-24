import { SettingsFrame } from "@/features/settings/ui/settings-frame";
import { currentVersion, releases } from "@/features/settings/server/changelog";

export default function Page() {
  return <SettingsFrame section="about" title="關於" description={`日常記帳 目前版本 ${currentVersion}`}>
    <h2 className="changelog-heading">更新內容</h2>
    {releases.map((release, index) => <section key={release.version} className="panel settings-panel changelog-release" aria-label={`版本 ${release.version}`}>
      <div className="changelog-release-title">
        <h3>版本 {release.version}</h3>
        {index === 0 && <span className="settings-default">目前版本</span>}
        <time dateTime={release.date}>{release.date.replaceAll("-", "/")}</time>
      </div>
      {release.sections.map((section) => <div key={section.title} className="changelog-section">
        <h4>{section.title}</h4>
        <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>
      </div>)}
    </section>)}
  </SettingsFrame>;
}
