import { SettingsWorkspace } from "@/components/settings-workspace";
import { currentVersion } from "@/server/changelog";

export default function Page() {
  return <SettingsWorkspace appVersion={currentVersion} />;
}
