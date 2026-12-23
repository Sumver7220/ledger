"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { categoryPath } from "@/shared/ui/categories";
import { paymentMethodOptions } from "@/shared/domain/payment-methods";
import { SETTINGS_GROUPS, SectionIcon, SettingsLoadError, type SettingsSectionKey } from "./settings-frame";
import { useSettings, type Settings } from "./settings-data";

function summaries(settings: Settings | null, appVersion: string): Partial<Record<SettingsSectionKey, string>> {
  const result: Partial<Record<SettingsSectionKey, string>> = { about: `版本 ${appVersion}` };
  if (!settings) return result;
  const active = settings.categories.filter((item) => !item.archived);
  const { category, paymentSource } = settings.defaults;
  const defaults = [category && categoryPath({ name: category.name, parentName: category.parentName }), paymentSource?.name].filter(Boolean);
  const methods = paymentMethodOptions(settings.paymentMethodOrder).map((item) => item.label);
  return {
    ...result,
    defaults: defaults.length ? defaults.join("・") : "未設定",
    categories: `支出 ${active.filter((item) => item.kind === "expense").length}・收入 ${active.filter((item) => item.kind === "income").length}`,
    "payment-sources": `${settings.paymentSources.filter((item) => !item.archived).length} 個`,
    "payment-methods": `${methods.slice(0, 2).join("、")}…`,
  };
}

/** 設定總覽：每項一列，右邊是目前的摘要，點進去才是完整的管理頁。 */
export function SettingsOverview({ appVersion }: { appVersion: string }) {
  const { settings, loadFailed, refresh } = useSettings();
  const meta = summaries(settings, appVersion);
  return <main id="main-content" tabIndex={-1} className="page-wrap settings-page settings-overview">
    <div className="page-heading"><div><h1>設定</h1></div></div>
    {loadFailed && <SettingsLoadError hasData={!!settings} onRetry={() => void refresh()} />}
    <div className="settings-overview-groups">
      {SETTINGS_GROUPS.map((group) => <section key={group.title} className="settings-overview-group" aria-labelledby={`settings-group-${group.title}`}>
        <h2 id={`settings-group-${group.title}`}>{group.title}</h2>
        <ul className="settings-overview-list">
          {group.items.map((item) => <li key={item.key}>
            <Link href={item.href} className="settings-overview-row">
              <SectionIcon icon={item.icon} tone={item.tone} />
              <span className="settings-overview-label">{item.label}</span>
              {meta[item.key] && <span className="settings-overview-meta">{meta[item.key]}</span>}
              <ChevronRight className="settings-overview-chevron" size={16} strokeWidth={2} aria-hidden="true" />
            </Link>
          </li>)}
        </ul>
      </section>)}
    </div>
  </main>;
}
