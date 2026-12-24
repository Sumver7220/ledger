"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft, CreditCard, Database, Info, ListOrdered, Mail, SlidersHorizontal, Tags, Users, Zap, type LucideIcon } from "lucide-react";
import { Button } from "@mantine/core";

export type SettingsSectionKey = "defaults" | "categories" | "payment-sources" | "payment-methods" | "shortcut" | "partner" | "invite" | "data" | "about";
type Section = { key: SettingsSectionKey; label: string; href: string; icon: LucideIcon; tone: "primary" | "expense" | "neutral" };

export const SETTINGS_GROUPS: Array<{ title: string; items: Section[] }> = [
  { title: "記帳", items: [
    { key: "defaults", label: "記帳預設值", href: "/settings/defaults", icon: SlidersHorizontal, tone: "primary" },
    { key: "categories", label: "分類", href: "/settings/categories", icon: Tags, tone: "expense" },
    { key: "payment-sources", label: "付款來源", href: "/settings/payment-sources", icon: CreditCard, tone: "primary" },
    { key: "payment-methods", label: "付款方式", href: "/settings/payment-methods", icon: ListOrdered, tone: "primary" },
  ] },
  { title: "捷徑與共用", items: [
    { key: "shortcut", label: "iPhone 捷徑", href: "/settings/shortcut", icon: Zap, tone: "neutral" },
    { key: "partner", label: "互相查看", href: "/settings/partner", icon: Users, tone: "neutral" },
    { key: "invite", label: "邀請註冊", href: "/settings/invite", icon: Mail, tone: "neutral" },
  ] },
  { title: "其他", items: [
    { key: "data", label: "資料與備份", href: "/settings/data", icon: Database, tone: "neutral" },
    { key: "about", label: "關於", href: "/settings/changelog", icon: Info, tone: "neutral" },
  ] },
];

export function SectionIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: Section["tone"] }) {
  return <span className="settings-icon" data-tone={tone} aria-hidden="true"><Icon size={18} strokeWidth={1.75} /></span>;
}

/** 桌面版子頁左側的設定選單；手機改用頁首的「‹ 設定」回到總覽。 */
function SettingsNav({ current }: { current: SettingsSectionKey }) {
  return <nav className="settings-nav" aria-label="設定項目">
    {SETTINGS_GROUPS.map((group) => <div key={group.title} className="settings-nav-group">
      <span className="settings-nav-title">{group.title}</span>
      {group.items.map((item) => <Link key={item.key} href={item.href} className="settings-nav-link" aria-current={item.key === current ? "page" : undefined}>{item.label}</Link>)}
    </div>)}
  </nav>;
}

export function SettingsLoadError({ hasData, onRetry }: { hasData: boolean; onRetry: () => void }) {
  return <div className="notice-banner" role="alert"><p>目前無法載入設定。{hasData ? "下面是上次載入的內容。" : ""}</p><Button type="button" variant="default" onClick={onRetry}>重新載入</Button></div>;
}

/** 設定子頁的共用外框：頁首（手機有返回）、桌面左側設定選單、內容。 */
export function SettingsFrame({ section, title, description, actions, children }: {
  section: SettingsSectionKey;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return <main id="main-content" tabIndex={-1} className="page-wrap settings-page settings-sub">
    <div className="page-heading">
      <div>
        <Link className="debt-back-link settings-back" href="/settings"><ChevronLeft size={18} strokeWidth={1.8} aria-hidden="true" />設定</Link>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="settings-heading-actions">{actions}</div>}
    </div>
    <div className="settings-split">
      <SettingsNav current={section} />
      <div className="settings-content">{children}</div>
    </div>
  </main>;
}
