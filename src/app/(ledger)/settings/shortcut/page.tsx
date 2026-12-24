import { ShortcutPanel } from "@/features/shortcut/ui/shortcut-panel";
import { SettingsFrame } from "@/features/settings/ui/settings-frame";

// 面板自己的標題和頁首重複，由 .settings-solo 收起。
export default function Page() {
  return <SettingsFrame section="shortcut" title="iPhone 捷徑"><div className="settings-solo"><ShortcutPanel /></div></SettingsFrame>;
}
