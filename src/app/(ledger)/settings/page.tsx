import { SettingsOverview } from "@/components/settings/settings-overview";
import { currentVersion } from "@/server/changelog";

export default function Page() {
  return <SettingsOverview appVersion={currentVersion} />;
}
