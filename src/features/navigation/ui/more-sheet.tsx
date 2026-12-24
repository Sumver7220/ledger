"use client";

import { Button, Drawer, NavLink } from "@mantine/core";
import { requestAnalysisRestart } from "@/shared/ui/analysis-restart";
import { GuardedLink as Link } from "@/shared/ui/navigation-guard";

/** 手機的「更多」：Mantine Drawer 從底部升起，停在底部導覽上方（導覽列仍可點，再按一次「更多」就收起）。 */
export function MoreSheet({ opened, month, pathname, readOnly = false, onClose }: { opened: boolean; month: string; pathname: string; readOnly?: boolean; onClose: () => void }) {
  const items = [
    ["預算", `/budgets/${month}`], ["固定與分期", "/scheduled"],
    // 查看對方帳本時只列開放的頁面。
    ...(readOnly ? [] : [["旅行", "/trips"], ["帳單對帳", "/reconcile"], ["設定", "/settings"]]),
  ];

  return <Drawer.Root opened={opened} onClose={onClose} position="bottom" size="auto" zIndex={35} classNames={{ root: "more-drawer", overlay: "sheet-overlay", inner: "more-drawer-inner", content: "mobile-sheet more-sheet" }}>
    <Drawer.Overlay />
    <Drawer.Content aria-label="更多">
      <h2>更多</h2>
      <nav aria-label="更多頁面">{items.map(([label, href]) => {
        const route = href.startsWith("/budgets/") ? "/budgets" : href;
        const current = pathname === route || pathname.startsWith(`${route}/`) || (route === "/settings" && pathname.startsWith("/import"));
        return <NavLink key={href} component={Link} href={href} label={label} active={current} aria-current={current ? "page" : undefined} rightSection={current ? <span className="more-current-note">目前頁面</span> : undefined} onNavigate={() => { if (href === "/analysis") requestAnalysisRestart(); onClose(); }} />;
      })}</nav>
      <Button type="button" variant="default" onClick={onClose}>關閉</Button>
    </Drawer.Content>
  </Drawer.Root>;
}
