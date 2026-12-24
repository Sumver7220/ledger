import { PartnerPanel } from "@/features/partners/ui/partner-panel";
import { SettingsFrame } from "@/features/settings/ui/settings-frame";

// 面板自己的標題和頁首重複，由 .settings-solo 收起。
export default function Page() {
  return <SettingsFrame section="partner" title="互相查看"><div className="settings-solo"><PartnerPanel /></div></SettingsFrame>;
}
