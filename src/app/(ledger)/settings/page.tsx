import { SettingsOverview } from "@/features/settings/ui/settings-overview";
import { currentVersion } from "@/features/settings/server/changelog";

export default function Page() {
  return <SettingsOverview appVersion={currentVersion} />;
}
