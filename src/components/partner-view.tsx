"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@mantine/core";
import { PARTNER_VIEW_COOKIE } from "@/lib/partner-view-cookie";

// 互相查看帳本的唯讀模式。查看狀態記在 session cookie（關閉瀏覽器即失效），由版面在伺服器讀取，
// 重新整理與換頁都維持；進入與離開時整頁重新載入，所有頁面從一開始就讀到正確的帳本。
// 查看期間：
// - 對 /api/v1 的請求自動帶 ledgerId（讀取拿到對方的帳本；萬一有寫入漏擋，伺服器會以「對方的帳本只能查看」拒絕，不會寫進自己的帳本）。
// - 各頁以 useReadOnly() 隱藏記帳、修改、刪除等操作。

/** 查看對方帳本時開放的頁面；其他頁面導回本月總覽。 */
const VIEWABLE_PATHS = ["/overview", "/records", "/budgets", "/scheduled", "/analysis"];

type Partner = { name: string; ledgerId: string };
type PartnerViewState = {
  partner: Partner | null;
  viewing: boolean;
  lostNotice: string;
  dismissLostNotice: () => void;
  enter: () => void;
  exit: () => void;
};

const noop = () => {};
const PartnerViewContext = createContext<PartnerViewState>({ partner: null, viewing: false, lostNotice: "", dismissLostNotice: noop, enter: noop, exit: noop });

// fetch 攔截讀的帳本；由 useLayoutEffect 設定，它比子元件第一次載入資料的 useEffect 先執行。
let viewingLedgerId: string | null = null;
let patched = false;

function isViewablePath(pathname: string) {
  return VIEWABLE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

function setViewCookie(on: boolean) {
  document.cookie = on ? `${PARTNER_VIEW_COOKIE}=partner; path=/; samesite=lax` : `${PARTNER_VIEW_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

function installFetchPatch() {
  if (patched) return;
  patched = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const ledgerId = viewingLedgerId;
    if (!ledgerId) return originalFetch(input, init);
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.origin);
    // 互相查看本身的端點屬於自己的帳號，不帶 ledgerId。
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/v1/") || url.pathname.startsWith("/api/v1/partner")) {
      return originalFetch(input, init);
    }
    url.searchParams.set("ledgerId", ledgerId);
    return originalFetch(input instanceof Request ? new Request(url, input) : url.toString(), init);
  };
}

export function PartnerViewProvider({ partner, viewing, lostPartnerName, children }: {
  partner: Partner | null;
  /** 伺服器依 cookie 與目前配對判斷是否正在查看。 */
  viewing: boolean;
  /** cookie 要求查看但已沒有配對時，最近一次解除配對的對象名稱（不知道時為空字串）；其他情況為 null。 */
  lostPartnerName: string | null;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [lostNotice, setLostNotice] = useState("");

  useLayoutEffect(() => {
    installFetchPatch();
    viewingLedgerId = viewing && partner ? partner.ledgerId : null;
  }, [viewing, partner]);

  useEffect(() => {
    if (lostPartnerName === null) return;
    // 對方已解除：回到自己的帳本並說明。
    setViewCookie(false);
    queueMicrotask(() => setLostNotice(lostPartnerName ? `已無法查看 ${lostPartnerName} 的帳本` : "已無法查看對方的帳本"));
  }, [lostPartnerName]);

  useEffect(() => {
    if (viewing && !isViewablePath(pathname)) router.replace("/overview");
  }, [viewing, pathname, router]);

  const value: PartnerViewState = {
    partner,
    viewing,
    lostNotice: viewing ? "" : lostNotice,
    dismissLostNotice: () => setLostNotice(""),
    // 刻意整頁重新載入：版面在用戶端換頁時不會重新產生，整頁載入才能讓伺服器依新的 cookie 決定查看狀態，
    // 各頁也會從頭用正確的帳本載入資料。
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    enter: () => { setViewCookie(true); window.location.assign("/overview"); },
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    exit: () => { setViewCookie(false); window.location.assign(`${window.location.pathname}${window.location.search}`); },
  };
  return <PartnerViewContext.Provider value={value}>{children}</PartnerViewContext.Provider>;
}

/** 主內容上方的提示列：查看中顯示唯讀提示；查看中被對方解除時說明已無法查看。 */
export function PartnerViewBanner() {
  const { partner, viewing, lostNotice, dismissLostNotice, exit } = useContext(PartnerViewContext);
  if (viewing && partner) return <div className="partner-view-banner" role="status">
    <span>正在查看 {partner.name} 的帳本（唯讀）</span>
    <Button type="button" size="xs" variant="white" onClick={exit}>回到我的帳本</Button>
  </div>;
  if (lostNotice) return <div className="partner-view-banner lost" role="status">
    <span>{lostNotice}</span>
    <Button type="button" size="xs" variant="white" onClick={dismissLostNotice}>知道了</Button>
  </div>;
  return null;
}

/** 導覽的「查看 {對方} 的帳本」：沒有配對或正在查看時不顯示。 */
export function PartnerViewLink({ className = "partner-view-link" }: { className?: string }) {
  const { partner, viewing, enter } = useContext(PartnerViewContext);
  if (!partner || viewing) return null;
  return <a className={className} href="/overview" onClick={(event) => { event.preventDefault(); enter(); }}>查看 {partner.name} 的帳本</a>;
}

export function usePartnerView() {
  return useContext(PartnerViewContext);
}

/** 正在查看對方的帳本（唯讀）時為 true；各頁據此隱藏改動資料的操作。 */
export function useReadOnly() {
  return useContext(PartnerViewContext).viewing;
}
