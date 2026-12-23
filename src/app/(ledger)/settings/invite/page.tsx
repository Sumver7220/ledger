import { InvitePanel } from "@/features/auth/ui/invite-panel";
import { SettingsFrame } from "@/features/settings/ui/settings-frame";

// 面板自己的標題和頁首重複，由 .settings-solo 收起。
export default function Page() {
  return <SettingsFrame section="invite" title="邀請註冊"><div className="settings-solo"><InvitePanel /></div></SettingsFrame>;
}
