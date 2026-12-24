"use client";

import { GuardedLink as Link, useNavigationGuard } from "@/shared/ui/navigation-guard";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ChartPie, CreditCard, Ellipsis, House, LayoutGrid, List, Plus, Repeat, Search, Settings, Wallet, Plane } from "lucide-react";
import { Button, NavLink, TextInput } from "@mantine/core";
import type { LucideIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { setSignedOutHandler } from "@/shared/ui/api";
import { authClient } from "@/features/auth/ui/auth-client";
import { EntrySheet } from "@/features/transactions/ui/entry-sheet";
import type { SavedEntry } from "@/features/transactions/ui/entry-types";
import { useEntrySettings } from "@/features/transactions/ui/use-entry-settings";
import { ColorSchemeMenu } from "./color-scheme-menu";
import { MoreSheet } from "./more-sheet";
import { requestRecordsRestart } from "@/shared/ui/records-restart";
import { requestAnalysisRestart } from "@/shared/ui/analysis-restart";
import { PartnerViewLink, usePartnerView } from "@/features/partners/ui/partner-view";
import { money, taipeiToday } from "@/shared/ui/format";

// 每次帶日期打開記帳表單都換一個編號，同一天再開也會重新帶入。
let entryDateRequest = 0;

export function LedgerNavigation({ name }: { name: string }) {
  const router = useRouter();
  const { confirmNavigation } = useNavigationGuard();
  const pathname = usePathname();
  const { viewing } = usePartnerView();
  const moreIsCurrent = ["/budgets", "/scheduled", "/trips", "/reconcile", "/settings", "/import"].some((route) => pathname === route || pathname.startsWith(`${route}/`));
  const [sheet, setSheet] = useState<"entry" | "more" | null>(null);
  const [draftKept, setDraftKept] = useState(false);
  const [entryType, setEntryType] = useState("支出");
  const [advanceType, setAdvanceType] = useState("我先付款");
  const [debtDirection, setDebtDirection] = useState<"lent" | "borrowed">("lent");
  const [saved, setSaved] = useState<SavedEntry | null>(null);
  // 其他頁面完成動作後要跨頁顯示的提示（例如刪除後回到清單）。
  const [notice, setNotice] = useState<string | null>(null);
  // 從月曆空日期打開時帶入的日期（002 FR-014）；id 讓同一天再開一次也會重新帶入。
  const [entryDate, setEntryDate] = useState<{ date: string; id: number } | null>(null);
  const month = taipeiToday().slice(0, 7);
  // 進站就先載好分類與付款來源；每次打開表單在背景更新一次，不讓使用者等。
  const { settings: entrySettings, failed: entrySettingsFailed, reload: reloadEntrySettings } = useEntrySettings(!viewing);
  useEffect(() => { if (sheet === "entry") void reloadEntrySettings(); }, [sheet, reloadEntrySettings]);
  // 登入過期時，所有頁面的請求都會回 401。各頁只會顯示載入失敗，重試也不會成功，所以集中在這裡導回登入頁。
  useEffect(() => {
    setSignedOutHandler(() => router.replace("/sign-in?expired=1"));
    return () => setSignedOutHandler(() => {});
  }, [router]);
  useEffect(() => {
    if (!saved && !notice) return;
    const timeout = window.setTimeout(() => { setSaved(null); setNotice(null); }, 6000);
    return () => window.clearTimeout(timeout);
  }, [saved, notice]);
  useEffect(() => {
    const show = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string } | null>).detail?.message;
      if (!message) return;
      setSaved(null);
      setNotice(message);
    };
    window.addEventListener("ledger:notice", show);
    return () => window.removeEventListener("ledger:notice", show);
  }, []);
  useEffect(() => {
    const open = (event: Event) => {
      // 唯讀時忽略各頁要求打開記帳表單（例如月曆的空日期）。
      if (viewing) return;
      const detail = (event as CustomEvent<{ entryType?: string; debtDirection?: "lent" | "borrowed"; date?: string } | null>).detail;
      setEntryDate(detail?.date ? { date: detail.date, id: ++entryDateRequest } : null);
      if (detail?.entryType) setEntryType(detail.entryType);
      if (detail?.debtDirection) setDebtDirection(detail.debtDirection);
      setSaved(null);
      setSheet("entry");
    };
    window.addEventListener("ledger:open-entry", open);
    return () => window.removeEventListener("ledger:open-entry", open);
  }, [viewing]);
  function openEntry() {
    setSaved(null);
    setEntryDate(null);
    // 上次沒存的內容還在時，類型也要維持原樣。
    if (!draftKept) setEntryType("支出");
    setSheet("entry");
  }
  function signOut() {
    confirmNavigation(() => { void authClient.signOut().then(() => router.replace("/sign-in")); });
  }
  return <>
    {/* 桌面：記帳與帳號在側欄；搜尋放在頁首帶右側（規格「桌面頂列的搜尋所有紀錄」，樣稿 2026-11-22）。 */}
    <aside className="desktop-sidebar" aria-label="桌面導覽側欄">
      <Link className="brand" href={"/overview"}><span className="brand-mark">記</span><span>日常記帳</span></Link>
      <div className="sidebar-actions">
        {!viewing && <Button type="button" className="desktop-entry-button" fullWidth aria-label="＋ 記一筆" leftSection={<Plus size={16} strokeWidth={1.8} aria-hidden="true" />} onClick={openEntry}>記一筆</Button>}
        <PartnerViewLink />
      </div>
      <nav aria-label="主要導覽" className="desktop-navigation">
        <SidebarLink icon={LayoutGrid} label="本月總覽" current={pathname === "/overview"} href="/overview" />
        <SidebarLink icon={List} label="所有紀錄" current={pathname.startsWith("/records")} href="/records" onNavigate={requestRecordsRestart} />
        <SidebarLink icon={Wallet} label="月預算" current={pathname.startsWith("/budgets")} href={`/budgets/${month}`} />
        <SidebarLink icon={Repeat} label="固定與分期" current={pathname === "/scheduled"} href="/scheduled" />
        <SidebarLink icon={ChartPie} label="分析" current={pathname === "/analysis"} href="/analysis" onNavigate={requestAnalysisRestart} />
        {!viewing && <SidebarLink icon={Plane} label="旅行" current={pathname.startsWith("/trips")} href="/trips" />}
        {!viewing && <SidebarLink icon={CreditCard} label="帳單對帳" current={pathname === "/reconcile"} href="/reconcile" />}
      </nav>
      {viewing ? <div className="sidebar-settings" aria-hidden="true" /> : <SidebarLink className="sidebar-settings" icon={Settings} label="設定" current={pathname.startsWith("/settings")} href="/settings" />}
      <div className="sidebar-account"><span title={name}>{name}</span><ColorSchemeMenu /><Button variant="subtle" color="gray" onClick={signOut}>登出</Button></div>
    </aside>
    {/* 從任何頁面直接找所有月份的紀錄；所有紀錄頁本身有搜尋，就不重複。 */}
    {!pathname.startsWith("/records") && <form className="sidebar-search desktop-search" role="search" aria-label="搜尋紀錄" onSubmit={(event) => {
      event.preventDefault();
      const query = String(new FormData(event.currentTarget).get("q") ?? "").trim();
      if (query) confirmNavigation(() => router.push(`/records?month=all&q=${encodeURIComponent(query)}`));
    }}>
      <TextInput name="q" type="search" aria-label="搜尋所有紀錄" placeholder="搜尋" leftSection={<Search size={16} strokeWidth={1.8} aria-hidden="true" />} />
    </form>}
    {/* 手機的頂列：品牌、外觀與登出。桌面不顯示。 */}
    <header className="topbar">
      <Link className="brand mobile-brand" href={"/overview"}><span className="brand-mark">記</span><span>日常記帳</span></Link>
      <div className="account"><PartnerViewLink /><ColorSchemeMenu /><Button variant="subtle" onClick={signOut}>登出</Button></div>
    </header>
    <nav className="mobile-navigation" aria-label="主要導覽">
      <Link aria-label="總覽" aria-current={pathname === "/overview" ? "page" : undefined} href={"/overview"}><House strokeWidth={1.8} aria-hidden="true" />總覽</Link>
      <Link aria-label="紀錄" aria-current={pathname.startsWith("/records") ? "page" : undefined} href={"/records"} onNavigate={requestRecordsRestart}><List strokeWidth={1.8} aria-hidden="true" />紀錄</Link>
      {!viewing && <button type="button" className="mobile-entry-action" aria-label="＋記帳" onClick={openEntry}><Plus strokeWidth={2} aria-hidden="true" /></button>}
      <Link aria-label="分析" aria-current={pathname === "/analysis" ? "page" : undefined} href={"/analysis"} onNavigate={requestAnalysisRestart}><ChartPie strokeWidth={1.8} aria-hidden="true" />分析</Link>
      <button type="button" aria-label="更多" aria-current={moreIsCurrent ? "true" : undefined} aria-expanded={sheet === "more"} onClick={() => setSheet(sheet === "more" ? null : "more")}><Ellipsis strokeWidth={1.8} aria-hidden="true" />更多</button>
    </nav>
    <MoreSheet opened={sheet === "more"} month={month} pathname={pathname} readOnly={viewing} onClose={() => setSheet(null)} />
    {!viewing && (sheet === "entry" || draftKept) && <EntrySheet
      open={sheet === "entry"}
      settings={entrySettings} settingsFailed={entrySettingsFailed}
      initialDate={entryDate}
      entryType={entryType} onEntryTypeChange={setEntryType}
      advanceType={advanceType} onAdvanceTypeChange={setAdvanceType}
      debtDirection={debtDirection} onDebtDirectionChange={setDebtDirection}
      onDismiss={(hasInput) => { setSheet(null); setDraftKept(hasInput); }}
      onCancel={() => { setSheet(null); setDraftKept(false); }}
      onSaved={(entry) => { setSheet(null); setDraftKept(false); setNotice(null); setSaved(entry); router.refresh(); }}
      onSavedAndNext={() => { setNotice(null); setSaved(null); router.refresh(); }}
    />}
    {saved && <div className="save-toast" role="status">
      <span>已儲存「{saved.title}」{money(saved.amount)}</span>
      <button type="button" onClick={() => { setSaved(null); setSheet("entry"); }}>再記一筆</button>
    </div>}
    {!saved && notice && <div className="save-toast" role="status">
      <span>{notice}</span>
      <button type="button" onClick={() => setNotice(null)}>知道了</button>
    </div>}
  </>;
}

/** 桌面側欄的一個連結：Mantine NavLink 包住會先確認未存內容的 GuardedLink。 */
function SidebarLink({ icon: Icon, label, current, className, ...link }: { icon: LucideIcon; label: string; current: boolean; className?: string } & Pick<ComponentProps<typeof Link>, "href" | "onNavigate">) {
  return <NavLink component={Link} {...link} className={className} label={label} active={current} aria-current={current ? "page" : undefined} leftSection={<Icon aria-hidden="true" />} />;
}
